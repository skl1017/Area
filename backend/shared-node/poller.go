package sharednode

import (
	"bytes"
	"context"
	"encoding/json"
	"time"
)

// PolledEventResult is one trigger item with JSON outputs for messaging layers.
type PolledEventResult struct {
	Key        string
	OccurredAt string
	Data       json.RawMessage
}

// Poller runs Poll for a registered trigger without generic types.
type Poller interface {
	Meta() Meta
	Poll(ctx context.Context, nc NodeContext, config json.RawMessage, cursor string) ([]PolledEventResult, string, error)
}

type registryPoller struct {
	meta Meta
	poll triggerPollFunc
}

type triggerPollFunc func(ctx context.Context, nc NodeContext, config json.RawMessage, cursor string) ([]PolledEventResult, string, error)

func (p registryPoller) Meta() Meta { return p.meta }

func (p registryPoller) Poll(ctx context.Context, nc NodeContext, config json.RawMessage, cursor string) ([]PolledEventResult, string, error) {
	return p.poll(ctx, nc, config, cursor)
}

// Trigger returns a type-erased poller for catalog trigger types that poll.
func (r *Registry) Trigger(typ string) (Poller, bool) {
	e, ok := r.nodes[typ]
	if !ok || e.meta.Kind != KindTrigger || e.poll == nil {
		return nil, false
	}
	return registryPoller{meta: e.meta, poll: e.poll}, true
}

type triggerWebhookFunc func(ctx context.Context, nc NodeContext, config json.RawMessage, req RawRequest) ([]PolledEventResult, error)

// WebhookRunner runs ParseWebhook for a registered webhook-only trigger.
type WebhookRunner interface {
	Meta() Meta
	ParseWebhook(ctx context.Context, nc NodeContext, config json.RawMessage, req RawRequest) ([]PolledEventResult, error)
}

type registryWebhook struct {
	meta    Meta
	webhook triggerWebhookFunc
}

func (w registryWebhook) Meta() Meta { return w.meta }

func (w registryWebhook) ParseWebhook(ctx context.Context, nc NodeContext, config json.RawMessage, req RawRequest) ([]PolledEventResult, error) {
	return w.webhook(ctx, nc, config, req)
}

// WebhookTrigger returns a type-erased webhook parser for catalog triggers
// that are fed by webhook only.
func (r *Registry) WebhookTrigger(typ string) (WebhookRunner, bool) {
	e, ok := r.nodes[typ]
	if !ok || e.meta.Kind != KindTrigger || e.webhook == nil {
		return nil, false
	}
	return registryWebhook{meta: e.meta, webhook: e.webhook}, true
}

func newTriggerPollFunc[T, U any](factory func(NodeContext) TriggerNode[T, U]) triggerPollFunc {
	return func(ctx context.Context, nc NodeContext, config json.RawMessage, cursor string) ([]PolledEventResult, string, error) {
		var cfg T
		dec := json.NewDecoder(bytes.NewReader(config))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&cfg); err != nil {
			return nil, "", err
		}
		node := factory(nc)
		events, newCursor, err := node.Poll(ctx, cfg, cursor)
		if err != nil {
			return nil, "", err
		}
		out, err := polledResultsFromEvents(events)
		if err != nil {
			return nil, "", err
		}
		return out, newCursor, nil
	}
}

func newTriggerWebhookFunc[T, U any](factory func(NodeContext) WebhookTrigger[T, U]) triggerWebhookFunc {
	return func(ctx context.Context, nc NodeContext, config json.RawMessage, req RawRequest) ([]PolledEventResult, error) {
		var cfg T
		dec := json.NewDecoder(bytes.NewReader(config))
		dec.DisallowUnknownFields()
		if err := dec.Decode(&cfg); err != nil {
			return nil, err
		}
		node := factory(nc)
		events, err := node.ParseWebhook(ctx, cfg, req)
		if err != nil {
			return nil, err
		}
		return polledResultsFromEvents(events)
	}
}

func polledResultsFromEvents[U any](events []TriggerEvent[U]) ([]PolledEventResult, error) {
	out := make([]PolledEventResult, 0, len(events))
	for _, ev := range events {
		data, err := json.Marshal(ev.Data)
		if err != nil {
			return nil, err
		}
		occurred := ev.OccurredAt
		if occurred.IsZero() {
			occurred = time.Now().UTC()
		}
		out = append(out, PolledEventResult{
			Key:        ev.Key,
			OccurredAt: occurred.UTC().Format("2006-01-02T15:04:05.000Z"),
			Data:       data,
		})
	}
	return out, nil
}
