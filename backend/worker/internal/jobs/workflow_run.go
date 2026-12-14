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

// Handler handles one job, publishing on pub. The job is acked once it
// returns nil, and retried otherwise.
type Handler func(ctx context.Context, pub Publisher, job Job) error

type Publisher interface {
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
func (c *Consumer) Run(ctx context.Context, conn *amqp.Connection, pub Publisher) error {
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

// handle settles one delivery: ack once handled, the retry ladder when its
// handling failed, q.dead when it is invalid or panicked, never a requeue
// loop. A job cancelled with ctx is not settled: the broker redelivers it.
func (c *Consumer) handle(ctx context.Context, pub Publisher, d amqp.Delivery) {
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

	if err := c.handler(ctx, pub, job); err != nil {
		if ctx.Err() != nil {
			log.Warn("job cancelled, left to redelivery", "error", err)
			return
		}
		c.retry(ctx, pub, d, job, err)
		return
	}
	if err := d.Ack(false); err != nil {
		// The channel is gone: the broker redelivers the job.
		log.Warn("ack failed", "error", err)
	}
}

// retry sends the job, attempt + 1, to the delay queue of its attempt, whose
// TTL routes it back to q.workflow.run through its CC; past the last delay,
// to q.dead (ARCHITECTURE.md, "Retries et q.dead").
func (c *Consumer) retry(ctx context.Context, pub Publisher, d amqp.Delivery, job Job, cause error) {
	log := c.logger.With("run_id", job.Run.RunID, "message_id", d.MessageId, "attempt", job.Envelope.Attempt)
	queue, ok := broker.RetryQueue(job.Envelope.Attempt)
	if !ok {
		log.Error("job failed, retries exhausted", "error", cause)
		c.deadLetter(ctx, pub, d, cause)
		return
	}
	env := job.Envelope
	env.Attempt++
	body, err := json.Marshal(env)
	if err != nil {
		c.deadLetter(ctx, pub, d, err)
		return
	}
	log.Warn("job failed, retrying", "error", cause, "queue", queue)
	c.forward(ctx, pub, d, broker.ExchangeRetry, queue, amqp.Publishing{
		ContentType: d.ContentType,
		MessageId:   d.MessageId,
		Type:        d.Type,
		Headers:     amqp.Table{"CC": []any{broker.QueueWorkflowRun}, errorHeader: cause.Error()},
		Body:        body,
	})
}

// deadLetter moves the message to q.dead. A job back from a retry queue
// still carries the CC of its retry, which would route it to q.workflow.run
// too.
func (c *Consumer) deadLetter(ctx context.Context, pub Publisher, d amqp.Delivery, cause error) {
	headers := maps.Clone(d.Headers)
	if headers == nil {
		headers = amqp.Table{}
	}
	delete(headers, "CC")
	delete(headers, "BCC")
	headers[errorHeader] = cause.Error()
	c.forward(ctx, pub, d, broker.ExchangeDLX, broker.QueueDead, amqp.Publishing{
		ContentType: d.ContentType,
		MessageId:   d.MessageId,
		Type:        d.Type,
		Headers:     headers,
		Body:        d.Body,
	})
}

// forward publishes msg, then acks d. If the publish is not confirmed, or no
// queue received it (mandatory publish), d goes back to its queue instead of
// being lost.
func (c *Consumer) forward(ctx context.Context, pub Publisher, d amqp.Delivery, exchange, key string, msg amqp.Publishing) {
	if err := pub.Publish(ctx, exchange, key, true, msg); err != nil {
		c.logger.Error("forward failed, requeueing", "error", err, "queue", key, "message_id", d.MessageId)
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
