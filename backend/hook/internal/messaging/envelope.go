// Package messaging defines the AMQP envelopes shared by hook-service and the worker.
package messaging

import (
	"encoding/base64"
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"
)

// SchemaVersion is the envelope schema version written by hook-service.
const SchemaVersion = 1

// Envelope is the common AMQP payload shape shared across AREA services.
type Envelope struct {
	MessageID     string          `json:"messageId"`
	Type          string          `json:"type"`
	SchemaVersion int             `json:"schemaVersion"`
	OccurredAt    string          `json:"occurredAt"`
	Traceparent   string          `json:"traceparent,omitempty"`
	Attempt       int             `json:"attempt"`
	Data          json.RawMessage `json:"data"`
}

// Message types carried in Envelope.Type.
const (
	TypeWorkflowActivated   = "workflow.activated"
	TypeWorkflowDeactivated = "workflow.deactivated"
	TypeTriggerPoll         = "trigger.poll"
	TypeTriggerWebhook      = "trigger.webhook"
	TypeTriggerPolled       = "trigger.polled"
	TypeWorkflowRun         = "workflow.run"
	TypeRunQueued           = "run.queued"
)

// Exchange names declared by hook-service.
const (
	ExchangeEvents = "area.events"
	ExchangeJobs   = "area.jobs"
)

// Routing keys bound by hook-service.
const (
	RKWorkflowActivated   = "workflow.activated"
	RKWorkflowDeactivated = "workflow.deactivated"
	RKTriggerPoll         = "trigger.poll"
	RKTriggerWebhook      = "trigger.webhook"
	RKTriggerPolled       = "trigger.polled"
	RKWorkflowRun         = "workflow.run"
	RKRunQueued           = "run.queued"
)

// WorkflowLifecycleData is published when a workflow is enabled or disabled.
type WorkflowLifecycleData struct {
	WorkflowID string          `json:"workflowId"`
	Version    int             `json:"version"`
	UserID     string          `json:"userId"`
	Trigger    json.RawMessage `json:"trigger"`
}

// TriggerDefinition is the trigger block inside a workflow version.
type TriggerDefinition struct {
	Type            string          `json:"type"`
	ConnectionID    *string         `json:"connectionId,omitempty"`
	Config          json.RawMessage `json:"config"`
	PollIntervalSec *int            `json:"pollIntervalSec,omitempty"`
}

// TriggerWebhookData is consumed by the Worker to parse an authenticated inbound request.
type TriggerWebhookData struct {
	SubscriptionID int64             `json:"subscriptionId"`
	Version        int               `json:"version"`
	UserID         string            `json:"userId"`
	Type           string            `json:"type"`
	Config         json.RawMessage   `json:"config"`
	Headers        map[string]string `json:"headers"`
	Body           string            `json:"body"`
}

// TriggerPollData is consumed by the Worker to call TriggerNode.Poll.
type TriggerPollData struct {
	SubscriptionID int64           `json:"subscriptionId"`
	Version        int             `json:"version"`
	UserID         string          `json:"userId"`
	Type           string          `json:"type"`
	Config         json.RawMessage `json:"config"`
	ConnectionID   *string         `json:"connectionId,omitempty"`
	Cursor         *string         `json:"cursor,omitempty"`
}

// TriggerPolledEvent is one normalized trigger item returned by the Worker.
type TriggerPolledEvent struct {
	Key        string          `json:"key"`
	OccurredAt string          `json:"occurredAt"`
	Data       json.RawMessage `json:"data"`
}

// TriggerPolledData is published after a successful poll.
type TriggerPolledData struct {
	SubscriptionID int64                `json:"subscriptionId"`
	Version        int                  `json:"version"`
	Events         []TriggerPolledEvent `json:"events"`
	Cursor         string               `json:"cursor"`
}

// Validate checks TriggerPolledData against the trigger.asyncapi contract.
func (d TriggerPolledData) Validate() error {
	if d.SubscriptionID < 1 {
		return fmt.Errorf("subscriptionId must be at least 1")
	}
	if d.Version < 1 {
		return fmt.Errorf("version must be at least 1")
	}
	for i, ev := range d.Events {
		if ev.Key == "" {
			return fmt.Errorf("events[%d]: missing key", i)
		}
		if ev.OccurredAt == "" {
			return fmt.Errorf("events[%d]: missing occurredAt", i)
		}
		if _, err := ParseOccurredAt(ev.OccurredAt); err != nil {
			return fmt.Errorf("events[%d]: %w", i, err)
		}
		if len(ev.Data) == 0 || ev.Data[0] != '{' {
			return fmt.Errorf("events[%d]: data must be a JSON object", i)
		}
	}
	return nil
}

// WorkflowRunData is the payload of a workflow.run job.
type WorkflowRunData struct {
	RunID        string                  `json:"runId"`
	WorkflowID   string                  `json:"workflowId"`
	Version      int                     `json:"version"`
	UserID       string                  `json:"userId"`
	Mode         string                  `json:"mode"`
	TriggerEvent WorkflowRunTriggerEvent `json:"triggerEvent"`
}

// WorkflowRunTriggerEvent is the trigger slice inside workflow.run.
type WorkflowRunTriggerEvent struct {
	Key        string          `json:"key"`
	OccurredAt string          `json:"occurredAt"`
	Data       json.RawMessage `json:"data"`
}

// RunQueuedData is published when a run is enqueued (same transaction as workflow.run).
type RunQueuedData struct {
	RunID           string  `json:"runId"`
	WorkflowID      string  `json:"workflowId"`
	WorkflowVersion int     `json:"workflowVersion"`
	UserID          string  `json:"userId"`
	Mode            string  `json:"mode"`
	TriggerEventKey *string `json:"triggerEventKey"`
	QueuedAt        string  `json:"queuedAt"`
}

// NewTriggerWebhookEnvelope builds a trigger.webhook outbox payload.
func NewTriggerWebhookEnvelope(
	subID int64,
	version int,
	userID, typ string,
	config json.RawMessage,
	headers map[string]string,
	rawBody []byte,
) (json.RawMessage, error) {
	msgID, err := uuidFromV7()
	if err != nil {
		return nil, err
	}
	data := TriggerWebhookData{
		SubscriptionID: subID,
		Version:        version,
		UserID:         userID,
		Type:           typ,
		Config:         config,
		Headers:        headers,
		Body:           base64.StdEncoding.EncodeToString(rawBody),
	}
	return NewEnvelope(msgID, TypeTriggerWebhook, 1, data)
}

// NewTriggerPollEnvelope builds a trigger.poll outbox payload.
func NewTriggerPollEnvelope(subID int64, version int, userID string, typ string, config json.RawMessage, conn *string, cursor *string) (json.RawMessage, error) {
	msgID, err := uuidFromV7()
	if err != nil {
		return nil, err
	}
	data := TriggerPollData{
		SubscriptionID: subID,
		Version:        version,
		UserID:         userID,
		Type:           typ,
		Config:         config,
		ConnectionID:   conn,
		Cursor:         cursor,
	}
	return NewEnvelope(msgID, TypeTriggerPoll, 1, data)
}

// NewWorkflowRunEnvelope builds a workflow.run outbox payload for one live trigger event.
func NewWorkflowRunEnvelope(runID string, sub *WorkflowRunFromSubscription, ev WorkflowRunTriggerEvent) (json.RawMessage, error) {
	msgID, err := uuidFromV7()
	if err != nil {
		return nil, err
	}
	data := WorkflowRunData{
		RunID:        runID,
		WorkflowID:   sub.WorkflowID,
		Version:      sub.Version,
		UserID:       sub.UserID,
		Mode:         "live",
		TriggerEvent: ev,
	}
	return NewEnvelope(msgID, TypeWorkflowRun, 1, data)
}

// NewRunQueuedEnvelope builds run.queued for the same run as workflow.run.
func NewRunQueuedEnvelope(runID string, sub *WorkflowRunFromSubscription, triggerKey string, queuedAt time.Time) (json.RawMessage, error) {
	msgID, err := uuidFromV7()
	if err != nil {
		return nil, err
	}
	key := triggerKey
	data := RunQueuedData{
		RunID:           runID,
		WorkflowID:      sub.WorkflowID,
		WorkflowVersion: sub.Version,
		UserID:          sub.UserID,
		Mode:            "live",
		TriggerEventKey: &key,
		QueuedAt:        FormatOccurredAt(queuedAt),
	}
	return NewEnvelope(msgID, TypeRunQueued, 1, data)
}

// WorkflowRunFromSubscription carries identity fields for run enqueue.
type WorkflowRunFromSubscription struct {
	WorkflowID string
	Version    int
	UserID     string
}

// FormatOccurredAt formats a timestamp for envelope fields.
func FormatOccurredAt(t time.Time) string {
	return t.UTC().Format("2006-01-02T15:04:05.000Z")
}

func uuidFromV7() (string, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return "", err
	}
	return id.String(), nil
}

// ParseOccurredAt parses Envelope.OccurredAt (UTC with optional millisecond precision).
func ParseOccurredAt(raw string) (time.Time, error) {
	for _, layout := range []string{
		"2006-01-02T15:04:05.000Z",
		time.RFC3339Nano,
		time.RFC3339,
	} {
		if ts, err := time.Parse(layout, raw); err == nil {
			return ts.UTC(), nil
		}
	}
	return time.Time{}, fmt.Errorf("parse occurredAt %q", raw)
}

// AttemptFromBody reads the retry counter from a message body (defaults to 1).
func AttemptFromBody(body []byte) int {
	var env Envelope
	if err := json.Unmarshal(body, &env); err != nil || env.Attempt < 1 {
		return 1
	}
	return env.Attempt
}

// ParseEnvelope decodes the outer envelope from an AMQP body.
func ParseEnvelope(body []byte) (*Envelope, error) {
	var env Envelope
	if err := json.Unmarshal(body, &env); err != nil {
		return nil, fmt.Errorf("decode envelope: %w", err)
	}
	if env.Type == "" {
		return nil, fmt.Errorf("decode envelope: missing type")
	}
	return &env, nil
}

// NewEnvelope builds an envelope with occurredAt in UTC with millisecond precision.
func NewEnvelope(messageID, typ string, attempt int, data any) (json.RawMessage, error) {
	raw, err := json.Marshal(data)
	if err != nil {
		return nil, err
	}
	env := Envelope{
		MessageID:     messageID,
		Type:          typ,
		SchemaVersion: SchemaVersion,
		OccurredAt:    time.Now().UTC().Format("2006-01-02T15:04:05.000Z"),
		Attempt:       attempt,
		Data:          raw,
	}
	out, err := json.Marshal(env)
	if err != nil {
		return nil, err
	}
	return out, nil
}
