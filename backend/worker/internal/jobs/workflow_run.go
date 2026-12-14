// Package jobs consumes the jobs of area.jobs (doc/api/v0/jobs.asyncapi.yaml).
package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"sync"
	"time"

	"github.com/google/uuid"
	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/consume"
	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
	"github.com/rayan-ouer/Area/backend/worker/internal/runevents"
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

// Handler handles one job, publishing its events with pub. The job is acked
// once it returns nil; an error sends it through the retry queues.
type Handler func(ctx context.Context, pub publisher, job Job) error

// Events returns the publisher of the run.* events of this delivery.
func (j Job) Events(pub runevents.Publisher) *runevents.Emitter {
	r := j.Run
	return runevents.New(pub, runevents.Run{
		RunID:           r.RunID,
		WorkflowID:      r.WorkflowID,
		WorkflowVersion: r.Version,
		UserID:          r.UserID,
		Mode:            r.Mode,
	}, r.TriggerEvent.Key, j.Envelope.Attempt, j.Envelope.Traceparent)
}

type publisher = consume.Publisher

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
			// Without a publisher, no event, retry or q.dead.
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

// handle settles one delivery: ack once handled; on a failure, retry after
// 5 s, 30 s then 5 min, then give up; give up at once on a panic or once a
// reaction succeeded (errActed); q.dead without a run.finished when the job is
// invalid or its run is over. A job cancelled with ctx is not settled: the
// broker redelivers it.
func (c *Consumer) handle(ctx context.Context, pub publisher, d amqp.Delivery) {
	var decoded *Job
	defer func() {
		if r := recover(); r != nil {
			c.logger.Error("job panicked", "panic", r, "message_id", d.MessageId, "stack", string(debug.Stack()))
			cause := fmt.Errorf("panic: %v", r)
			if decoded == nil {
				consume.DeadLetter(ctx, pub, d, cause, c.logger)
				return
			}
			c.giveUp(ctx, pub, d, *decoded, cause, runevents.CodeWorkerPanic)
		}
	}()
	job, err := Decode(d.Body)
	if err != nil {
		c.logger.Warn("invalid job", "error", err, "message_id", d.MessageId)
		consume.DeadLetter(ctx, pub, d, err, c.logger)
		return
	}
	job.Redelivered = d.Redelivered
	decoded = &job
	log := c.logger.With("run_id", job.Run.RunID, "message_id", job.Envelope.MessageID, "attempt", job.Envelope.Attempt)

	if err := c.handler(ctx, pub, job); err != nil {
		if ctx.Err() != nil {
			log.Warn("job cancelled, left to redelivery", "error", err)
			return
		}
		if !errors.As(err, new(*errActed)) && consume.Retry(ctx, pub, d, broker.QueueWorkflowRun, err, c.logger.With("run_id", job.Run.RunID)) {
			return
		}
		if errors.As(err, new(*errRunOver)) {
			log.Error("run over but its run.finished is not confirmed", "error", err)
			consume.DeadLetter(ctx, pub, d, err, c.logger)
			return
		}
		log.Error("job failed for good", "error", err)
		c.giveUp(ctx, pub, d, job, err, runevents.CodeRetriesExhausted)
		return
	}
	consume.Ack(d, log)
}

// giveUp ends the run failed, then moves the job to q.dead. The error of the
// run is the one of the node in cause, if any, or code. The job goes to q.dead
// even if run.finished is not confirmed: a requeue would run it again at once,
// side effects included; the run then stays running in the history.
func (c *Consumer) giveUp(ctx context.Context, pub publisher, d amqp.Delivery, job Job, cause error, code string) {
	runErr := &engine.RunError{Code: code, Message: cause.Error()}
	if re := (*engine.RunError)(nil); errors.As(cause, &re) {
		runErr = re
	}
	if err := job.Events(pub).Finished(ctx, engine.StatusFailed, runErr); err != nil {
		c.logger.Error("run.finished not confirmed, the run stays running", "error", err, "run_id", job.Run.RunID, "message_id", d.MessageId)
		cause = fmt.Errorf("%w (run.finished not confirmed: %w)", cause, err)
	}
	consume.DeadLetter(ctx, pub, d, cause, c.logger)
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
