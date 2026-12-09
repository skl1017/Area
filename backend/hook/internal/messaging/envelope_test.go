package messaging_test

import (
	"testing"

	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

func TestParseEnvelope(t *testing.T) {
	body := []byte(`{"messageId":"x","type":"workflow.activated","schemaVersion":1,"occurredAt":"2026-01-01T00:00:00.000Z","attempt":1,"data":{}}`)
	env, err := messaging.ParseEnvelope(body)
	if err != nil {
		t.Fatal(err)
	}
	if env.Type != messaging.TypeWorkflowActivated {
		t.Fatalf("type: %q", env.Type)
	}
}

func TestParseEnvelopeRejectsMissingType(t *testing.T) {
	_, err := messaging.ParseEnvelope([]byte(`{"data":{}}`))
	if err == nil {
		t.Fatal("expected error")
	}
}
