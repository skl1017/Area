package cursor

import (
	"testing"
	"time"

	"github.com/google/uuid"
)

func TestWebhookListCursorRoundTrip(t *testing.T) {
	id := uuid.New()
	at := time.Date(2026, 1, 2, 3, 4, 5, 0, time.UTC)
	enc := EncodeWebhookList(at.UnixNano(), id)
	got, err := DecodeWebhookList(enc)
	if err != nil {
		t.Fatal(err)
	}
	if got.CreatedAtUnixNano != at.UnixNano() || got.ID != id {
		t.Fatalf("got %+v", got)
	}
}
