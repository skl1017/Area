// Package cursor encodes opaque pagination tokens for hook-service list endpoints.
package cursor

import (
	"encoding/base64"
	"encoding/json"
	"fmt"

	"github.com/google/uuid"
)

type webhookPayload struct {
	U int64  `json:"u"`
	I string `json:"i"`
}

// WebhookListAfter is the position after which the next page of webhooks is read.
type WebhookListAfter struct {
	CreatedAtUnixNano int64
	ID                uuid.UUID
}

// EncodeWebhookList returns an opaque cursor for a webhook row.
func EncodeWebhookList(createdAtUnixNano int64, id uuid.UUID) string {
	raw, _ := json.Marshal(webhookPayload{U: createdAtUnixNano, I: id.String()})
	return base64.RawURLEncoding.EncodeToString(raw)
}

// DecodeWebhookList parses a cursor from listWebhooks.
func DecodeWebhookList(cursor string) (WebhookListAfter, error) {
	var zero WebhookListAfter
	if cursor == "" {
		return zero, fmt.Errorf("empty cursor")
	}
	raw, err := base64.RawURLEncoding.DecodeString(cursor)
	if err != nil {
		return zero, err
	}
	var p webhookPayload
	if err := json.Unmarshal(raw, &p); err != nil {
		return zero, err
	}
	id, err := uuid.Parse(p.I)
	if err != nil {
		return zero, err
	}
	return WebhookListAfter{CreatedAtUnixNano: p.U, ID: id}, nil
}
