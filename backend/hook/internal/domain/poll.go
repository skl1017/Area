package domain

import (
	"encoding/json"
	"time"
)

// PolledEvent is one normalized trigger item after poll, before dedup.
type PolledEvent struct {
	Key        string
	OccurredAt time.Time
	Data       json.RawMessage
}

// UniqueByKey drops duplicate keys within one poll batch, keeping first occurrence order.
func UniqueByKey(events []PolledEvent) []PolledEvent {
	if len(events) == 0 {
		return nil
	}
	seen := make(map[string]struct{}, len(events))
	out := make([]PolledEvent, 0, len(events))
	for _, ev := range events {
		if ev.Key == "" {
			continue
		}
		if _, dup := seen[ev.Key]; dup {
			continue
		}
		seen[ev.Key] = struct{}{}
		out = append(out, ev)
	}
	return out
}
