package polls_test

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"log/slog"
	"testing"

	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
	"github.com/rayan-ouer/Area/backend/worker/internal/polls"
)

type whIn struct{}
type whOut struct {
	X int `json:"x" area:"label=wh.ok.x"`
}

type okWebhookTrigger struct{}

func (okWebhookTrigger) Meta() sharednode.Meta {
	return sharednode.Meta{Type: "wh.ok", Service: "wh", Kind: sharednode.KindTrigger, Version: 1, Cardinality: sharednode.CardinalityOne}
}

func (okWebhookTrigger) ParseWebhook(_ context.Context, _ whIn, _ sharednode.RawRequest) ([]sharednode.TriggerEvent[whOut], error) {
	return []sharednode.TriggerEvent[whOut]{{Key: "d1"}}, nil
}

type badWebhookTrigger struct{}

func (badWebhookTrigger) Meta() sharednode.Meta {
	return sharednode.Meta{Type: "wh.bad", Service: "wh", Kind: sharednode.KindTrigger, Version: 1, Cardinality: sharednode.CardinalityOne}
}

func (badWebhookTrigger) ParseWebhook(context.Context, whIn, sharednode.RawRequest) ([]sharednode.TriggerEvent[whOut], error) {
	return nil, sharednode.NewError(sharednode.CodeInvalidInput, "bad payload", false)
}

type retryWebhookTrigger struct{}

func (retryWebhookTrigger) Meta() sharednode.Meta {
	return sharednode.Meta{Type: "wh.retry", Service: "wh", Kind: sharednode.KindTrigger, Version: 1, Cardinality: sharednode.CardinalityOne}
}

func (retryWebhookTrigger) ParseWebhook(context.Context, whIn, sharednode.RawRequest) ([]sharednode.TriggerEvent[whOut], error) {
	return nil, errors.New("transient")
}

func webhookRegistry(t *testing.T) *sharednode.Registry {
	t.Helper()
	r := sharednode.NewRegistry()
	r.AddService(sharednode.Service{ID: "wh", Auth: sharednode.AuthNone})
	sharednode.RegisterWebhookTrigger(r, func(sharednode.NodeContext) sharednode.WebhookTrigger[whIn, whOut] { return okWebhookTrigger{} })
	sharednode.RegisterWebhookTrigger(r, func(sharednode.NodeContext) sharednode.WebhookTrigger[whIn, whOut] { return badWebhookTrigger{} })
	sharednode.RegisterWebhookTrigger(r, func(sharednode.NodeContext) sharednode.WebhookTrigger[whIn, whOut] { return retryWebhookTrigger{} })
	if err := r.Err(); err != nil {
		t.Fatal(err)
	}
	return r
}

func webhookData(typ string) polls.TriggerWebhookData {
	return polls.TriggerWebhookData{
		SubscriptionID: 1,
		Version:        1,
		UserID:         testUserID,
		Type:           typ,
		Config:         json.RawMessage(`{}`),
		Headers:        map[string]string{"X-Area-Delivery": "d1", "X-Area-Event": "issues"},
		Body:           base64.StdEncoding.EncodeToString([]byte(`{}`)),
	}
}

func TestDecodeTriggerWebhook(t *testing.T) {
	env, err := message.New(polls.TypeTriggerWebhook, webhookData("wh.ok"))
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(env)
	decoded, err := polls.DecodeWebhook(body)
	if err != nil {
		t.Fatal(err)
	}
	if string(decoded.RawBody) != `{}` {
		t.Fatalf("raw body = %q", decoded.RawBody)
	}
}

func TestHandleWebhookPublishesPolled(t *testing.T) {
	reg := webhookRegistry(t)
	pub := &recordPub{}
	c := polls.NewConsumer(reg, nil, nil, slog.Default())
	env, _ := message.New(polls.TypeTriggerWebhook, webhookData("wh.ok"))
	body, _ := json.Marshal(env)
	d := amqp.Delivery{Body: body, MessageId: env.MessageID}
	c.HandleWebhookForTest(context.Background(), pub, d)
	if len(pub.last.Body) == 0 {
		t.Fatal("expected publish")
	}
	var out message.Envelope
	if err := json.Unmarshal(pub.last.Body, &out); err != nil {
		t.Fatal(err)
	}
	if out.Type != polls.TypeTriggerPolled {
		t.Fatalf("type = %q", out.Type)
	}
}

func TestHandleWebhookInvalidInputDeadLetters(t *testing.T) {
	reg := webhookRegistry(t)
	pub := &recordPub{}
	c := polls.NewConsumer(reg, nil, nil, slog.Default())
	env, _ := message.New(polls.TypeTriggerWebhook, webhookData("wh.bad"))
	body, _ := json.Marshal(env)
	acked := false
	d := amqp.Delivery{
		Body: body, MessageId: env.MessageID,
		Acknowledger: ackRecorder{ack: func(bool, bool) error { acked = true; return nil }},
	}
	c.HandleWebhookForTest(context.Background(), pub, d)
	if !acked {
		t.Fatal("expected ack after dead letter")
	}
	if pub.last.Type == polls.TypeTriggerPolled {
		t.Fatal("must not publish trigger.polled")
	}
}

func TestHandleWebhookRetryableAckedWithoutPolled(t *testing.T) {
	reg := webhookRegistry(t)
	pub := &recordPub{}
	c := polls.NewConsumer(reg, nil, nil, slog.Default())
	env, _ := message.New(polls.TypeTriggerWebhook, webhookData("wh.retry"))
	body, _ := json.Marshal(env)
	acked := false
	d := amqp.Delivery{
		Body: body, MessageId: env.MessageID,
		Acknowledger: ackRecorder{ack: func(bool, bool) error { acked = true; return nil }},
	}
	c.HandleWebhookForTest(context.Background(), pub, d)
	if !acked {
		t.Fatal("expected ack on retry")
	}
	if pub.exchange != "area.retry" {
		t.Fatalf("publish exchange = %q, want area.retry", pub.exchange)
	}
	if pub.last.Type == polls.TypeTriggerPolled {
		t.Fatal("must not publish trigger.polled")
	}
}

func TestHandleWebhookUnknownTypeDeadLetters(t *testing.T) {
	reg := webhookRegistry(t)
	pub := &recordPub{}
	c := polls.NewConsumer(reg, nil, nil, slog.Default())
	env, _ := message.New(polls.TypeTriggerWebhook, webhookData("ai.ok"))
	body, _ := json.Marshal(env)
	acked := false
	d := amqp.Delivery{
		Body: body, MessageId: env.MessageID,
		Acknowledger: ackRecorder{ack: func(bool, bool) error { acked = true; return nil }},
	}
	c.HandleWebhookForTest(context.Background(), pub, d)
	if !acked {
		t.Fatal("expected ack")
	}
	if pub.last.Type == polls.TypeTriggerPolled {
		t.Fatal("poll-only trigger must not run from webhook queue")
	}
}
