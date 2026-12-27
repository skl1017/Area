package webhook

import (
	"context"
	"net/http"
	"testing"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

func TestReceivedParseWebhook(t *testing.T) {
	ctx := context.Background()
	var trig sharednode.WebhookTrigger[ReceivedConfig, ReceivedEvent] = Received{}

	h := http.Header{}
	h.Set(headerAreaDelivery, "del-1")
	h.Set(headerAreaEvent, "issues.opened")
	events, err := trig.ParseWebhook(ctx, ReceivedConfig{WebhookID: "550e8400-e29b-41d4-a716-446655440000"}, sharednode.RawRequest{
		Headers: h,
		Body:    []byte(`{"issue":{"title":"Hello"}}`),
	})
	if err != nil || len(events) != 1 || events[0].Key != "del-1" {
		t.Fatalf("events=%+v err=%v", events, err)
	}
	if events[0].Data.Event != "issues.opened" {
		t.Fatalf("event=%q", events[0].Data.Event)
	}
	title, _ := events[0].Data.Body["issue"].(map[string]any)["title"].(string)
	if title != "Hello" {
		t.Fatalf("body=%v", events[0].Data.Body)
	}

	_, err = trig.ParseWebhook(ctx, ReceivedConfig{}, sharednode.RawRequest{Headers: http.Header{}, Body: []byte(`{}`)})
	if err == nil || sharednode.IsRetryable(err) {
		t.Fatalf("missing delivery must be non-retryable: %v", err)
	}

	_, err = trig.ParseWebhook(ctx, ReceivedConfig{}, sharednode.RawRequest{
		Headers: h,
		Body:    []byte(`[]`),
	})
	if err == nil {
		t.Fatal("array body must fail")
	}
}

func TestReceivedConfigCatalog(t *testing.T) {
	inputs, err := sharednode.InputsOf[ReceivedConfig]()
	if err != nil {
		t.Fatal(err)
	}
	if len(inputs) != 1 || inputs[0].Key != "webhookId" || inputs[0].Resource != "webhook" {
		t.Fatalf("inputs=%+v", inputs)
	}
	outputs, err := sharednode.OutputsOf[ReceivedEvent]()
	if err != nil {
		t.Fatal(err)
	}
	if len(outputs) != 2 || outputs[1].Type != sharednode.TypeObject || outputs[1].Key != "body" {
		t.Fatalf("outputs=%+v", outputs)
	}
}

func TestReceivedRegistry(t *testing.T) {
	r := sharednode.NewRegistry()
	r.AddService(Service)
	sharednode.RegisterWebhookTrigger(r, NewReceived)
	if err := r.Err(); err != nil {
		t.Fatal(err)
	}
	if _, ok := r.Trigger("webhook.received"); ok {
		t.Fatal("webhook.received must not poll")
	}
	w, ok := r.WebhookTrigger("webhook.received")
	if !ok {
		t.Fatal("missing webhook trigger")
	}
	if w.Meta().Type != "webhook.received" {
		t.Fatalf("meta=%+v", w.Meta())
	}
}
