// Worker: consumes workflow.run with manual acks, runs a fake node and
// routes failures to the retry queue, then to the DLQ after MaxAttempts.
// amqp091-go has no auto-reconnect, so the reconnect loop lives here.
package main

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/area/spikes/rabbitmq/common"
	amqp "github.com/rabbitmq/amqp091-go"
)

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()

	name, _ := os.Hostname()
	for {
		err := run(ctx, name)
		if ctx.Err() != nil {
			log.Printf("[%s] shutting down", name)
			return
		}
		log.Printf("[%s] connection lost (%v), reconnecting in 2s", name, err)
		select {
		case <-ctx.Done():
			return
		case <-time.After(2 * time.Second):
		}
	}
}

// run holds one connection until it drops; the caller reconnects.
func run(ctx context.Context, name string) error {
	conn, err := amqp.Dial(common.URL())
	if err != nil {
		return err
	}
	defer conn.Close()
	closed := conn.NotifyClose(make(chan *amqp.Error, 1))

	ch, err := conn.Channel()
	if err != nil {
		return err
	}
	if err := common.DeclareTopology(ch); err != nil {
		return err
	}
	// One unacked message at a time: a crash only loses the job in progress.
	if err := ch.Qos(1, 0, false); err != nil {
		return err
	}

	// Separate channel for retry/DLQ publishes, in confirm mode.
	pub, err := conn.Channel()
	if err != nil {
		return err
	}
	if err := pub.Confirm(false); err != nil {
		return err
	}

	deliveries, err := ch.Consume(common.RunQueue, name, false, false, false, false, nil)
	if err != nil {
		return err
	}
	log.Printf("[%s] connected, consuming %s", name, common.RunQueue)

	for {
		select {
		case <-ctx.Done():
			return nil
		case e := <-closed:
			if e == nil {
				return errors.New("connection closed")
			}
			return e
		case d, ok := <-deliveries:
			if !ok {
				return errors.New("delivery channel closed")
			}
			handle(ctx, name, pub, d)
		}
	}
}

func handle(ctx context.Context, name string, pub *amqp.Channel, d amqp.Delivery) {
	var job common.Job
	if err := json.Unmarshal(d.Body, &job); err != nil {
		log.Printf("[%s] invalid message, sending to DLQ: %v", name, err)
		forward(ctx, name, pub, d, common.DLQ, d.Body, amqp.Table{common.ErrorHeader: err.Error()})
		return
	}

	attempt := common.Attempt(d.Headers)
	log.Printf("[%s] job=%s node=%s attempt=%d/%d redelivered=%v",
		name, job.ID, job.Node, attempt+1, common.MaxAttempts, d.Redelivered)

	err := execute(job.Node, attempt)
	if err == nil {
		if ackErr := d.Ack(false); ackErr != nil {
			// The channel died while we were working: the broker will redeliver.
			log.Printf("[%s] job=%s done but ack failed: %v", name, job.ID, ackErr)
			return
		}
		log.Printf("[%s] job=%s done, acked", name, job.ID)
		return
	}

	headers := amqp.Table{common.AttemptHeader: int32(attempt + 1), common.ErrorHeader: err.Error()}
	if attempt+1 >= common.MaxAttempts {
		log.Printf("[%s] job=%s failed (%v), max attempts reached -> %s", name, job.ID, err, common.DLQ)
		forward(ctx, name, pub, d, common.DLQ, d.Body, headers)
		return
	}
	log.Printf("[%s] job=%s failed (%v) -> %s, retry in %dms", name, job.ID, err, common.RetryQueue, common.RetryDelayMs)
	forward(ctx, name, pub, d, common.RetryQueue, d.Body, headers)
}

// forward publishes to another queue, then acks the original. If the publish
// is not confirmed, the original goes back to its queue instead of being lost.
func forward(ctx context.Context, name string, pub *amqp.Channel, d amqp.Delivery, queue string, body []byte, headers amqp.Table) {
	if err := common.Publish(ctx, pub, queue, body, headers); err != nil {
		log.Printf("[%s] publish to %s failed (%v), requeueing", name, queue, err)
		_ = d.Nack(false, true)
		return
	}
	_ = d.Ack(false)
}

// execute fakes a workflow node.
func execute(node string, attempt int) error {
	switch node {
	case "ok":
		time.Sleep(500 * time.Millisecond)
		return nil
	case "slow": // long enough to docker kill the worker mid-job
		time.Sleep(15 * time.Second)
		return nil
	case "flaky": // fails on the first 2 attempts, then succeeds
		time.Sleep(500 * time.Millisecond)
		if attempt < 2 {
			return fmt.Errorf("temporary failure %d/2", attempt+1)
		}
		return nil
	case "fail":
		time.Sleep(500 * time.Millisecond)
		return errors.New("permanent failure")
	}
	return fmt.Errorf("unknown node %q", node)
}
