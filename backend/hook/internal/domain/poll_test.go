package domain_test

import (
	"encoding/json"
	"testing"
	"time"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
)

func TestUniqueByKey(t *testing.T) {
	ts := time.Date(2026, 1, 1, 12, 0, 0, 0, time.UTC)
	events := domain.UniqueByKey([]domain.PolledEvent{
		{Key: "a", OccurredAt: ts, Data: json.RawMessage(`{}`)},
		{Key: ""},
		{Key: "b", OccurredAt: ts, Data: json.RawMessage(`{}`)},
		{Key: "a", OccurredAt: ts, Data: json.RawMessage(`{"dup":true}`)},
	})
	if len(events) != 2 || events[0].Key != "a" || events[1].Key != "b" {
		t.Fatalf("events: %+v", events)
	}
}
