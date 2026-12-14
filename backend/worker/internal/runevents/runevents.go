// Package runevents publishes the run.* events of the Worker
// (doc/api/v0/run.asyncapi.yaml): run.started, run.step.started,
// run.step.completed and run.finished, consumed by run-service.
package runevents

import (
	"context"
	"encoding/json"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

// Event types, which are also their routing keys on area.events.
const (
	TypeRunStarted    = "run.started"
	TypeStepStarted   = "run.step.started"
	TypeStepCompleted = "run.step.completed"
	TypeRunFinished   = "run.finished"
)

// MaxItemsBytes bounds the serialized JSON of itemsIn, and of itemsOut.
const MaxItemsBytes = 64 << 10

// Codes of a run that fails outside of any node.
const (
	CodeVersionNotFound  = "VERSION_NOT_FOUND"
	CodeRetriesExhausted = "RETRIES_EXHAUSTED"
	CodeWorkerPanic      = "WORKER_PANIC"
	// CodeRunFailed covers a failed run that carries no error, which the
	// engine never returns.
	CodeRunFailed = "RUN_FAILED"
)

// Publisher sends to RabbitMQ with confirms.
type Publisher interface {
	Publish(ctx context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error
}

// Run is what every run-level event repeats about the run.
type Run struct {
	RunID           string `json:"runId"`
	WorkflowID      string `json:"workflowId"`
	WorkflowVersion int    `json:"workflowVersion"`
	UserID          string `json:"userId"`
	Mode            string `json:"mode"`
}

// Emitter publishes the events of one delivery of a workflow.run job. It is
// the engine.Observer of the run.
type Emitter struct {
	pub Publisher
	run Run
	// triggerEventKey is nil in test mode.
	triggerEventKey *string
	// attempt is the attempt of the job, and so of each of its steps.
	attempt     int
	traceparent string
}

// New returns the Emitter of a run. triggerEventKey is ignored in test mode;
// attempt is the attempt of the job envelope; traceparent, if any, is copied
// to every event.
func New(pub Publisher, run Run, triggerEventKey string, attempt int, traceparent string) *Emitter {
	e := &Emitter{pub: pub, run: run, attempt: attempt, traceparent: traceparent}
	if run.Mode != "test" {
		e.triggerEventKey = &triggerEventKey
	}
	return e
}

var _ engine.Observer = (*Emitter)(nil)

type StepPlan struct {
	NodeID   string `json:"nodeId"`
	NodeType string `json:"nodeType"`
	Position int    `json:"position"`
}

type RunStartedData struct {
	Run
	TriggerEventKey *string           `json:"triggerEventKey"`
	StartedAt       message.Timestamp `json:"startedAt"`
	Steps           []StepPlan        `json:"steps"`
}

type StepStartedData struct {
	RunID     string            `json:"runId"`
	NodeID    string            `json:"nodeId"`
	NodeType  string            `json:"nodeType"`
	Position  int               `json:"position"`
	Attempt   int               `json:"attempt"`
	StartedAt message.Timestamp `json:"startedAt"`
}

type NodeError struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

type StepCompletedData struct {
	RunID      string            `json:"runId"`
	NodeID     string            `json:"nodeId"`
	NodeType   string            `json:"nodeType"`
	Position   int               `json:"position"`
	Attempt    int               `json:"attempt"`
	Status     engine.Status     `json:"status"`
	ItemsIn    []map[string]any  `json:"itemsIn"`
	ItemsOut   []map[string]any  `json:"itemsOut"`
	Truncated  bool              `json:"truncated"`
	Error      *NodeError        `json:"error"`
	StartedAt  message.Timestamp `json:"startedAt"`
	FinishedAt message.Timestamp `json:"finishedAt"`
}

type RunError struct {
	// NodeID is nil for a run-level error.
	NodeID  *string `json:"nodeId"`
	Code    string  `json:"code"`
	Message string  `json:"message"`
}

type RunFinishedData struct {
	Run
	Status     engine.Status     `json:"status"`
	Error      *RunError         `json:"error"`
	FinishedAt message.Timestamp `json:"finishedAt"`
}

// RunStarted publishes run.started, once per delivery of the job.
func (e *Emitter) RunStarted(ctx context.Context, steps []engine.Step) error {
	plan := make([]StepPlan, len(steps))
	for i, s := range steps {
		plan[i] = StepPlan{NodeID: s.NodeID, NodeType: s.Type, Position: s.Position}
	}
	return e.publish(ctx, TypeRunStarted, RunStartedData{
		Run:             e.run,
		TriggerEventKey: e.triggerEventKey,
		StartedAt:       now(),
		Steps:           plan,
	})
}

func (e *Emitter) StepStarted(ctx context.Context, s engine.Step) error {
	return e.publish(ctx, TypeStepStarted, StepStartedData{
		RunID:     e.run.RunID,
		NodeID:    s.NodeID,
		NodeType:  s.Type,
		Position:  s.Position,
		Attempt:   e.attempt,
		StartedAt: message.Timestamp{Time: s.StartedAt},
	})
}

// StepCompleted publishes run.step.completed, with the secret inputs masked
// and the items cut to MaxItemsBytes each.
func (e *Emitter) StepCompleted(ctx context.Context, s engine.Step) error {
	in, cutIn := Truncate(s.MaskedItemsIn())
	out, cutOut := Truncate(s.ItemsOut)
	var nodeErr *NodeError
	if s.Status == engine.StatusFailed && s.Error != nil {
		nodeErr = &NodeError{Code: s.Error.Code, Message: s.Error.Message, Retryable: s.Error.Retryable}
	}
	return e.publish(ctx, TypeStepCompleted, StepCompletedData{
		RunID:      e.run.RunID,
		NodeID:     s.NodeID,
		NodeType:   s.Type,
		Position:   s.Position,
		Attempt:    e.attempt,
		Status:     s.Status,
		ItemsIn:    in,
		ItemsOut:   out,
		Truncated:  cutIn || cutOut,
		Error:      nodeErr,
		StartedAt:  message.Timestamp{Time: s.StartedAt},
		FinishedAt: message.Timestamp{Time: s.FinishedAt},
	})
}

// Finished publishes run.finished. A failed run always carries an error: when
// runErr is nil, CodeRunFailed.
func (e *Emitter) Finished(ctx context.Context, status engine.Status, runErr *engine.RunError) error {
	data := RunFinishedData{Run: e.run, Status: status, FinishedAt: now()}
	if status == engine.StatusFailed {
		if runErr == nil {
			runErr = &engine.RunError{Code: CodeRunFailed, Message: "the run failed"}
		}
		data.Error = &RunError{Code: runErr.Code, Message: runErr.Message}
		if runErr.NodeID != "" {
			data.Error.NodeID = &runErr.NodeID
		}
	}
	return e.publish(ctx, TypeRunFinished, data)
}

// publish sends one event on area.events, persistent and confirmed. It is not
// mandatory: an event with no consumer yet is not an error.
func (e *Emitter) publish(ctx context.Context, typ string, data any) error {
	env, err := message.New(typ, data)
	if err != nil {
		return err
	}
	env.Traceparent = e.traceparent
	body, err := json.Marshal(env)
	if err != nil {
		return err
	}
	return e.pub.Publish(ctx, broker.ExchangeEvents, typ, false, amqp.Publishing{
		MessageId: env.MessageID,
		Type:      typ,
		Body:      body,
	})
}

// Truncate keeps the first items whose JSON array fits in MaxItemsBytes, and
// reports whether any was dropped. It never returns nil.
func Truncate(items []map[string]any) ([]map[string]any, bool) {
	out := make([]map[string]any, 0, len(items))
	size := len("[]")
	for _, item := range items {
		b, err := json.Marshal(item)
		if err != nil {
			return out, true
		}
		add := len(b)
		if len(out) > 0 {
			add++ // the comma
		}
		if size+add > MaxItemsBytes {
			return out, true
		}
		size += add
		out = append(out, item)
	}
	return out, false
}

func now() message.Timestamp { return message.Timestamp{Time: time.Now()} }
