package domain

import "github.com/rayan-ouer/Area/backend/hook/internal/messaging"

// EventKeys returns non-empty deduplication keys from a trigger.polled payload.
func EventKeys(events []messaging.TriggerPolledEvent) []string {
	keys := make([]string, 0, len(events))
	for _, ev := range events {
		if ev.Key != "" {
			keys = append(keys, ev.Key)
		}
	}
	return keys
}
