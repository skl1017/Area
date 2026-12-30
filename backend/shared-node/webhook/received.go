package webhook

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"io"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// WebhookIDPattern is the save-time pattern for a webhook UUID.
const WebhookIDPattern = `^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$`

const (
	headerAreaEvent    = "X-Area-Event"
	headerAreaDelivery = "X-Area-Delivery"
)

// ReceivedConfig is the trigger instance configuration.
type ReceivedConfig struct {
	WebhookID string `json:"webhookId" area:"required,resource=webhook,pattern=^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$,label=webhook.received.webhookId"`
}

// ReceivedEvent is published when a signed request hits the configured webhook URL.
type ReceivedEvent struct {
	Event string         `json:"event" area:"label=webhook.received.event"`
	Body  map[string]any `json:"body" area:"label=webhook.received.body"`
}

type Received struct {
	nc sharednode.NodeContext
}

func NewReceived(nc sharednode.NodeContext) sharednode.WebhookTrigger[ReceivedConfig, ReceivedEvent] {
	return Received{nc: nc}
}

func (Received) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type:        "webhook.received",
		Service:     "webhook",
		Kind:        sharednode.KindTrigger,
		Version:     1,
		Cardinality: sharednode.CardinalityOne,
	}
}

// ParseWebhook normalizes headers already verified by hook-service and parses the JSON body.
func (Received) ParseWebhook(_ context.Context, _ ReceivedConfig, req sharednode.RawRequest) ([]sharednode.TriggerEvent[ReceivedEvent], error) {
	delivery := req.Headers.Get(headerAreaDelivery)
	if delivery == "" {
		return nil, sharednode.NewError(sharednode.CodeInvalidInput, "missing "+headerAreaDelivery, false)
	}
	body, err := parseJSONObject(req.Body)
	if err != nil {
		return nil, err
	}
	return []sharednode.TriggerEvent[ReceivedEvent]{{
		Key:  delivery,
		Data: ReceivedEvent{Event: req.Headers.Get(headerAreaEvent), Body: body},
	}}, nil
}

func parseJSONObject(raw []byte) (map[string]any, error) {
	if len(raw) == 0 {
		return map[string]any{}, nil
	}
	dec := json.NewDecoder(bytes.NewReader(raw))
	dec.UseNumber()
	var body map[string]any
	if err := dec.Decode(&body); err != nil {
		return nil, sharednode.NewError(sharednode.CodeInvalidInput, "body must be a JSON object", false)
	}
	if err := dec.Decode(&struct{}{}); err != nil && !errors.Is(err, io.EOF) {
		return nil, sharednode.NewError(sharednode.CodeInvalidInput, "body must be a JSON object", false)
	}
	if body == nil {
		body = map[string]any{}
	}
	return body, nil
}

var _ sharednode.WebhookTrigger[ReceivedConfig, ReceivedEvent] = Received{}
