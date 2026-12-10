package sharednode

import (
	"context"
	"net/http"
	"time"
)

// DefaultPollInterval is the poll interval of a trigger that has no reason to
// choose another one.
const DefaultPollInterval = 60 * time.Second

// TriggerEvent is one occurrence detected by a trigger.
type TriggerEvent[U any] struct {
	// Key deduplicates the event; it comes from a provider id, e.g.
	// "<issueId>:opened" for GitHub or the message id for Gmail.
	Key        string
	OccurredAt time.Time
	// Data is what the trigger publishes in the run started by this event.
	Data U
}

// TriggerNode detects Actions. T is its configuration, U the data of one
// event; their tags declare its inputs and outputs, as for a Node. In a run,
// the engine publishes the event data as the trigger's output: a trigger has
// no Run.
type TriggerNode[T, U any] interface {
	Meta() Meta
	PollInterval() time.Duration
	// Poll returns the events that appeared after cursor, and the new cursor.
	// An empty cursor is the baseline: return no event, only the current
	// cursor, so that history is never replayed.
	Poll(ctx context.Context, config T, cursor string) ([]TriggerEvent[U], string, error)
}

// WebhookParser is implemented by a trigger that can also be fed by webhook.
// It checks the provider signature and normalizes the payload.
type WebhookParser[T, U any] interface {
	ParseWebhook(ctx context.Context, config T, req RawRequest) ([]TriggerEvent[U], error)
}

// RawRequest is the webhook request as received by hook-service.
type RawRequest struct {
	Headers http.Header
	Body    []byte
}
