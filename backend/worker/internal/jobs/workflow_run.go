// Package jobs consumes the jobs of area.jobs (doc/api/v0/jobs.asyncapi.yaml).
package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"runtime/debug"
	"sync"
	"time"

	"github.com/google/uuid"
	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

// TypeWorkflowRun is the envelope type of the job.
const TypeWorkflowRun = "workflow.run"

const (
	// drainTimeout bounds the wait for the jobs in progress at shutdown;
	// the ones still running are then cancelled and redelivered to another
	// Worker.
	drainTimeout = 40 * time.Second
	// abandonTimeout bounds the wait for cancelled jobs to return, so the
	// next session does not run them a second time alongside.
	abandonTimeout = 10 * time.Second
	// errorHeader carries, on a message sent to q.dead, why it was.
	errorHeader = "x-area-error"
)

// WorkflowRun is the data of a workflow.run job.
type WorkflowRun struct {
	RunID        string       `json:"runId"`
	WorkflowID   string       `json:"workflowId"`
	Version      int          `json:"version"`
	UserID       string       `json:"userId"`
	Mode         string       `json:"mode"`
	TriggerEvent TriggerEvent `json:"triggerEvent"`
}

type TriggerEvent struct {
	Key        string            `json:"key"`
	OccurredAt message.Timestamp `json:"occurredAt"`
	Data       json.RawMessage   `json:"data"`
}

// Job is a decoded delivery.
type Job struct {
	Envelope    message.Envelope
	Run         WorkflowRun
	Redelivered bool
}

// Handler handles one job. The job is acked once it returns nil.
type Handler func(ctx context.Context, job Job) error

type publisher interface {
	Publish(ctx context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error
	// Done is closed once the publisher can no longer publish.
	Done() <-chan struct{}
}

// Consumer consumes q.workflow.run, one connection at a time.
type Consumer struct {
	handler Handler
	// prefetch is the number of unacked jobs a Worker holds, and runs, at once.
	prefetch int
	logger   *slog.Logger
}

func NewConsumer(handler Handler, prefetch int, logger *slog.Logger) *Consumer {
	return &Consumer{handler: handler, prefetch: prefetch, logger: logger}
}

// Run consumes on its own channel of conn until ctx is done (nil, after the
// jobs in progress are over) or the consume channel or pub is lost (error,
// after the jobs in progress are cancelled). It never returns while its jobs
// run, unless they ignore their cancellation.
func (c *Consumer) Run(ctx context.Context, conn *amqp.Connection, pub publisher) error {
	ch, err := conn.Channel()
	if err != nil {
		return fmt.Errorf("open consume channel: %w", err)
	}
	defer func() { _ = ch.Close() }()
	if err := ch.Qos(c.prefetch, 0, false); err != nil {
		return fmt.Errorf("set prefetch: %w", err)
	}
	tag := "worker-" + uuid.NewString()
	deliveries, err := ch.Consume(broker.QueueWorkflowRun, tag, false, false, false, false, nil)
	if err != nil {
		return fmt.Errorf("consume %s: %w", broker.QueueWorkflowRun, err)
	}
	c.logger.Info("consuming", "queue", broker.QueueWorkflowRun, "prefetch", c.prefetch)

	// Jobs are not cancelled by the shutdown, which gives them drainTimeout
	// to finish and be acked; they are cancelled when the session is lost.
	jobCtx, cancelJobs := context.WithCancel(context.WithoutCancel(ctx))
	defer cancelJobs()
	var inFlight sync.WaitGroup
	// abandon cancels the jobs in progress, which the broker redelivers, and
	// waits for them to return.
	abandon := func() {
		cancelJobs()
		if !wait(&inFlight, abandonTimeout) {
			c.logger.Error("cancelled jobs still running, they may run twice")
		}
	}
	for {
		select {
		case <-ctx.Done():
			_ = ch.Cancel(tag, false)
			if !wait(&inFlight, drainTimeout) {
				c.logger.Warn("jobs still running at shutdown, left to redelivery")
				abandon()
			}
			return nil
		case <-pub.Done():
			// Without a publisher, no job can go to q.dead.
			abandon()
			return errors.New("publish channel closed")
		case d, ok := <-deliveries:
			if !ok {
				// The jobs in progress can no longer be acked: the broker
				// redelivers them.
				abandon()
				return errors.New("delivery channel closed")
			}
			// One goroutine per job (at most prefetch): a lost connection is
			// seen at once, not at the end of the job in progress.
			inFlight.Go(func() { c.handle(jobCtx, pub, d) })
		}
	}
}

// wait reports whether every job of inFlight returned within timeout.
func wait(inFlight *sync.WaitGroup, timeout time.Duration) bool {
	done := make(chan struct{})
	go func() {
		inFlight.Wait()
		close(done)
	}()
	select {
	case <-done:
		return true
	case <-time.After(timeout):
		return false
	}
}

// handle settles one delivery: ack once handled, q.dead when it is invalid or
// its handling failed or panicked (no retry queue before T057), never a
// requeue loop. A job cancelled with ctx is not settled: the broker
// redelivers it.
func (c *Consumer) handle(ctx context.Context, pub publisher, d amqp.Delivery) {
	defer func() {
		if r := recover(); r != nil {
			c.logger.Error("job panicked", "panic", r, "message_id", d.MessageId, "stack", string(debug.Stack()))
			c.deadLetter(ctx, pub, d, fmt.Errorf("panic: %v", r))
		}
	}()
	job, err := Decode(d.Body)
	if err != nil {
		c.logger.Warn("invalid job", "error", err, "message_id", d.MessageId)
		c.deadLetter(ctx, pub, d, err)
		return
	}
	job.Redelivered = d.Redelivered
	log := c.logger.With("run_id", job.Run.RunID, "message_id", job.Envelope.MessageID)

	if err := c.handler(ctx, job); err != nil {
		if ctx.Err() != nil {
			log.Warn("job cancelled, left to redelivery", "error", err)
			return
		}
		log.Error("job failed", "error", err)
		c.deadLetter(ctx, pub, d, err)
		return
	}
	if err := d.Ack(false); err != nil {
		// The channel is gone: the broker redelivers the job.
		log.Warn("ack failed", "error", err)
	}
}

// deadLetter moves the message to q.dead, then acks it. If the move is not
// confirmed, or no queue received it (mandatory publish), the message goes
// back to its queue instead of being lost.
func (c *Consumer) deadLetter(ctx context.Context, pub publisher, d amqp.Delivery, cause error) {
	headers := maps.Clone(d.Headers)
	if headers == nil {
		headers = amqp.Table{}
	}
	headers[errorHeader] = cause.Error()
	err := pub.Publish(ctx, broker.ExchangeDLX, broker.QueueDead, true, amqp.Publishing{
		ContentType: d.ContentType,
		MessageId:   d.MessageId,
		Type:        d.Type,
		Headers:     headers,
		Body:        d.Body,
	})
	if err != nil {
		c.logger.Error("send to q.dead failed, requeueing", "error", err, "message_id", d.MessageId)
		if err := d.Nack(false, true); err != nil {
			c.logger.Warn("nack failed", "error", err, "message_id", d.MessageId)
		}
		return
	}
	if err := d.Ack(false); err != nil {
		c.logger.Warn("ack failed", "error", err, "message_id", d.MessageId)
	}
}

// Decode reads a workflow.run job and checks it against the contract.
func Decode(body []byte) (Job, error) {
	env, err := message.Decode(body, TypeWorkflowRun)
	if err != nil {
		return Job{}, err
	}
	var run WorkflowRun
	if err := json.Unmarshal(env.Data, &run); err != nil {
		return Job{}, fmt.Errorf("invalid data: %w", err)
	}
	if err := run.validate(); err != nil {
		return Job{}, fmt.Errorf("invalid data: %w", err)
	}
	return Job{Envelope: env, Run: run}, nil
}

func (r WorkflowRun) validate() error {
	for name, id := range map[string]string{"runId": r.RunID, "workflowId": r.WorkflowID, "userId": r.UserID} {
		if _, err := uuid.Parse(id); err != nil {
			return fmt.Errorf("%s %q is not a uuid", name, id)
		}
	}
	switch {
	case r.Version < 1:
		return fmt.Errorf("version must be at least 1, got %d", r.Version)
	case r.Mode != "live" && r.Mode != "test":
		return fmt.Errorf("unknown mode %q", r.Mode)
	case r.TriggerEvent.Key == "":
		return errors.New("missing triggerEvent.key")
	case r.TriggerEvent.OccurredAt.IsZero():
		return errors.New("missing triggerEvent.occurredAt")
	case !message.IsObject(r.TriggerEvent.Data):
		return errors.New("triggerEvent.data must be an object")
	}
	return nil
}
