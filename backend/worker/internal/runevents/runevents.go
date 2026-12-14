// Package runevents publishes the run.* events of a run
// (doc/api/v0/run.asyncapi.yaml).
package runevents

import (
	"context"
	"encoding/json"
	"maps"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

const (
	TypeStarted       = "run.started"
	TypeStepStarted   = "run.step.started"
	TypeStepCompleted = "run.step.completed"
	TypeFinished      = "run.finished"
)

const (
	// MaxItemsSize bounds the serialized JSON of itemsIn and of itemsOut.
	MaxItemsSize = 64 << 10
	masked       = "***"
)

// Run is the identity of a run, carried by every run-level event.
type Run struct {
	RunID      string
	WorkflowID string
	Version    int
	UserID     string
	Mode       string
	// TriggerEventKey is ignored in test mode, where the contract wants null.
	TriggerEventKey string
}

type publisher interface {
	Publish(ctx context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error
}

// Recorder publishes the events of one delivery of a workflow.run job. It is
// the engine.Observer of the run.
type Recorder struct {
	pub     publisher
	run     Run
	attempt int
}

// New returns the Recorder of run, whose job is on its attempt-th delivery.
func New(pub publisher, run Run, attempt int) *Recorder {
	return &Recorder{pub: pub, run: run, attempt: attempt}
}

type runFields struct {
	RunID           string `json:"runId"`
	WorkflowID      string `json:"workflowId"`
	WorkflowVersion int    `json:"workflowVersion"`
	UserID          string `json:"userId"`
	Mode            string `json:"mode"`
}

type stepPlan struct {
	NodeID   string `json:"nodeId"`
	NodeType string `json:"nodeType"`
	Position int    `json:"position"`
}

type startedData struct {
	runFields
	TriggerEventKey *string           `json:"triggerEventKey"`
	StartedAt       message.Timestamp `json:"startedAt"`
	Steps           []stepPlan        `json:"steps"`
}

type stepFields struct {
	RunID     string            `json:"runId"`
	NodeID    string            `json:"nodeId"`
	NodeType  string            `json:"nodeType"`
	Position  int               `json:"position"`
	Attempt   int               `json:"attempt"`
	StartedAt message.Timestamp `json:"startedAt"`
}

type stepCompletedData struct {
	stepFields
	Status     engine.Status     `json:"status"`
	ItemsIn    []map[string]any  `json:"itemsIn"`
	ItemsOut   []map[string]any  `json:"itemsOut"`
	Truncated  bool              `json:"truncated"`
	Error      *nodeError        `json:"error"`
	FinishedAt message.Timestamp `json:"finishedAt"`
}

type nodeError struct {
	Code      string `json:"code"`
	Message   string `json:"message"`
	Retryable bool   `json:"retryable"`
}

type finishedData struct {
	runFields
	Status     engine.Status     `json:"status"`
	Error      *runError         `json:"error"`
	FinishedAt message.Timestamp `json:"finishedAt"`
}

type runError struct {
	NodeID  *string `json:"nodeId"`
	Code    string  `json:"code"`
	Message string  `json:"message"`
}

func (r *Recorder) fields() runFields {
	return runFields{
		RunID:           r.run.RunID,
		WorkflowID:      r.run.WorkflowID,
		WorkflowVersion: r.run.Version,
		UserID:          r.run.UserID,
		Mode:            r.run.Mode,
	}
}

func (r *Recorder) stepFields(s engine.Step) stepFields {
	return stepFields{
		RunID:     r.run.RunID,
		NodeID:    s.NodeID,
		NodeType:  s.Type,
		Position:  s.Position,
		Attempt:   r.attempt,
		StartedAt: message.Timestamp{Time: s.StartedAt},
	}
}

func (r *Recorder) RunStarted(ctx context.Context, steps []engine.Step) error {
	d := startedData{runFields: r.fields(), StartedAt: message.Timestamp{Time: steps[0].StartedAt}}
	if r.run.Mode != "test" {
		d.TriggerEventKey = &r.run.TriggerEventKey
	}
	for _, s := range steps {
		d.Steps = append(d.Steps, stepPlan{NodeID: s.NodeID, NodeType: s.Type, Position: s.Position})
	}
	return r.publish(ctx, TypeStarted, d)
}

func (r *Recorder) StepStarted(ctx context.Context, s engine.Step) error {
	return r.publish(ctx, TypeStepStarted, r.stepFields(s))
}

func (r *Recorder) StepCompleted(ctx context.Context, s engine.Step) error {
	in, cutIn := truncate(mask(s.ItemsIn, s.Secrets))
	out, cutOut := truncate(s.ItemsOut)
	d := stepCompletedData{
		stepFields: r.stepFields(s),
		Status:     s.Status,
		ItemsIn:    in,
		ItemsOut:   out,
		Truncated:  cutIn || cutOut,
		FinishedAt: message.Timestamp{Time: s.FinishedAt},
	}
	if s.Error != nil {
		d.Error = &nodeError{Code: s.Error.Code, Message: s.Error.Message, Retryable: s.Error.Retryable}
	}
	return r.publish(ctx, TypeStepCompleted, d)
}

// Finished publishes run.finished; runErr is nil unless status is failed.
func (r *Recorder) Finished(ctx context.Context, status engine.Status, runErr *engine.RunError) error {
	d := finishedData{runFields: r.fields(), Status: status, FinishedAt: message.Timestamp{Time: time.Now()}}
	if runErr != nil {
		d.Error = &runError{Code: runErr.Code, Message: runErr.Message}
		if runErr.NodeID != "" {
			d.Error.NodeID = &runErr.NodeID
		}
	}
	return r.publish(ctx, TypeFinished, d)
}

// publish is mandatory: the Worker declares q.run.events, so an event no
// queue receives is a failure.
func (r *Recorder) publish(ctx context.Context, typ string, data any) error {
	env, err := message.New(typ, data)
	if err != nil {
		return err
	}
	body, err := json.Marshal(env)
	if err != nil {
		return err
	}
	return r.pub.Publish(ctx, broker.ExchangeEvents, typ, true, amqp.Publishing{
		MessageId: env.MessageID,
		Type:      typ,
		Body:      body,
	})
}

func mask(items []map[string]any, secrets []string) []map[string]any {
	if len(secrets) == 0 {
		return items
	}
	out := make([]map[string]any, len(items))
	for i, it := range items {
		out[i] = maps.Clone(it)
		for _, k := range secrets {
			if _, ok := out[i][k]; ok {
				out[i][k] = masked
			}
		}
	}
	return out
}

// truncate drops whole items from the end until the JSON array fits in
// MaxItemsSize. An item that cannot be encoded is dropped too.
func truncate(items []map[string]any) ([]map[string]any, bool) {
	size := len("[]")
	for i, it := range items {
		b, err := json.Marshal(it)
		if err != nil {
			return items[:i], true
		}
		if i > 0 {
			size++
		}
		size += len(b)
		if size > MaxItemsSize {
			return items[:i], true
		}
	}
	if items == nil {
		return []map[string]any{}, false
	}
	return items, false
}

var _ engine.Observer = (*Recorder)(nil)
