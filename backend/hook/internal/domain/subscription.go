package domain

import (
	"encoding/json"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

// Status is the lifecycle state of a trigger subscription.
type Status string

// Subscription statuses stored on trigger_subscriptions.
const (
	StatusBaseline   Status = "baseline"
	StatusActive     Status = "active"
	StatusPausedAuth Status = "paused_auth"
)

// Mode distinguishes poll-scheduled triggers from webhook-fed ones.
type Mode string

const (
	ModePoll    Mode = "poll"
	ModeWebhook Mode = "webhook"
)

// webhookTriggerTypes are catalog triggers with no Poll implementation.
var webhookTriggerTypes = map[string]struct{}{
	"webhook.received": {},
}

// SubscriptionMode returns the persistence mode for a catalog trigger type.
func SubscriptionMode(triggerType string) Mode {
	if _, ok := webhookTriggerTypes[triggerType]; ok {
		return ModeWebhook
	}
	return ModePoll
}

// StatusOnActivate is the subscription status right after workflow.activated.
func StatusOnActivate(triggerType string) Status {
	if SubscriptionMode(triggerType) == ModeWebhook {
		return StatusActive
	}
	return StatusBaseline
}

// Subscription is a trigger subscription row used by services.
type Subscription struct {
	ID           int64
	WorkflowID   uuid.UUID
	Version      int
	UserID       uuid.UUID
	TriggerType  string
	Config       json.RawMessage
	ConnectionID *uuid.UUID
	Cursor       *string
	Status       Status
	IntervalSec  int
	NextPollAt   time.Time
}

// Activation is the data needed to upsert a subscription on workflow.activated.
type Activation struct {
	WorkflowID   uuid.UUID
	Version      int
	UserID       uuid.UUID
	TriggerType  string
	Config       json.RawMessage
	ConnectionID *uuid.UUID
	IntervalSec  int
}

// ClaimedSubscription is a due subscription returned by the scheduler claim.
type ClaimedSubscription struct {
	ID           int64
	Version      int
	UserID       uuid.UUID
	TriggerType  string
	Config       json.RawMessage
	ConnectionID *uuid.UUID
	Cursor       *string
	IntervalSec  int
}

// NewActivation parses a workflow.activated payload into domain data.
func NewActivation(data messaging.WorkflowLifecycleData, defaultPollIntervalSec int) (Activation, error) {
	if defaultPollIntervalSec <= 0 {
		defaultPollIntervalSec = 60
	}

	var trig messaging.TriggerDefinition
	if err := json.Unmarshal(data.Trigger, &trig); err != nil {
		return Activation{}, invalidInput(fmt.Errorf("parse trigger: %w", err))
	}
	if trig.Type == "" {
		return Activation{}, invalidInput(fmt.Errorf("parse trigger: missing type"))
	}
	if trig.Config == nil {
		trig.Config = json.RawMessage(`{}`)
	}

	interval := defaultPollIntervalSec
	if trig.PollIntervalSec != nil && *trig.PollIntervalSec > 0 {
		interval = *trig.PollIntervalSec
	}

	workflowID, err := uuid.Parse(data.WorkflowID)
	if err != nil {
		return Activation{}, invalidInput(fmt.Errorf("workflowId: %w", err))
	}
	userID, err := uuid.Parse(data.UserID)
	if err != nil {
		return Activation{}, invalidInput(fmt.Errorf("userId: %w", err))
	}

	var connID *uuid.UUID
	if trig.ConnectionID != nil && *trig.ConnectionID != "" {
		parsed, err := uuid.Parse(*trig.ConnectionID)
		if err != nil {
			return Activation{}, invalidInput(fmt.Errorf("connectionId: %w", err))
		}
		connID = &parsed
	}

	return Activation{
		WorkflowID:   workflowID,
		Version:      data.Version,
		UserID:       userID,
		TriggerType:  trig.Type,
		Config:       trig.Config,
		ConnectionID: connID,
		IntervalSec:  interval,
	}, nil
}

// ParseWorkflowID parses a workflow id string for deactivate operations.
func ParseWorkflowID(workflowID string) (uuid.UUID, error) {
	id, err := uuid.Parse(workflowID)
	if err != nil {
		return uuid.Nil, invalidInput(fmt.Errorf("workflowId: %w", err))
	}
	return id, nil
}
