// Package messaging defines the AMQP envelopes shared by hook-service and the worker.
package messaging

import (
	"encoding/json"
	"fmt"
	"time"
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
	TypeTriggerPolled       = "trigger.polled"
	TypeWorkflowRun         = "workflow.run"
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
	RKTriggerPolled       = "trigger.polled"
	RKWorkflowRun         = "workflow.run"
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

// TriggerPollData is consumed by the Worker to call TriggerNode.Poll.
type TriggerPollData struct {
	SubscriptionID int64           `json:"subscriptionId"`
	Version        int             `json:"version"`
	Type           string          `json:"type"`
	Config         json.RawMessage `json:"config"`
	ConnectionID   *string         `json:"connectionId,omitempty"`
	Cursor         *string         `json:"cursor,omitempty"`
}

// TriggerPolledEvent is one normalized trigger item returned by the Worker.
type TriggerPolledEvent struct {
	Key  string          `json:"key"`
	Data json.RawMessage `json:"data,omitempty"`
}

// TriggerPolledData is published after a successful poll.
type TriggerPolledData struct {
	SubscriptionID int64                `json:"subscriptionId"`
	Version        int                  `json:"version"`
	Events         []TriggerPolledEvent `json:"events"`
	Cursor         string               `json:"cursor"`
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
