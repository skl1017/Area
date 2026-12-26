package domain

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"
)

// Webhook is a user-registered inbound HTTP endpoint at POST /hooks/{id}.
type Webhook struct {
	ID             uuid.UUID
	UserID         uuid.UUID
	Name           string
	Source         string
	SecretEnc      []byte
	CreatedAt      time.Time
	LastReceivedAt *time.Time
}

// HasSecret reports whether a signing secret is stored.
func (w Webhook) HasSecret() bool {
	return len(w.SecretEnc) > 0
}

// WebhookSample is the latest payload seen for one event type on a webhook.
type WebhookSample struct {
	Event      string
	Body       []byte
	ReceivedAt time.Time
}

// WebhookLinkedSubscription is an active workflow subscription for webhook intake.
type WebhookLinkedSubscription struct {
	ID          int64
	Version     int
	UserID      uuid.UUID
	TriggerType string
	Config      json.RawMessage
}
