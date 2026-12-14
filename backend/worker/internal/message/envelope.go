// Package message is the common envelope of every AREA message
// (ARCHITECTURE.md, "Topologie"; Envelope in doc/api/v0/*.asyncapi.yaml).
package message

import (
	"bytes"
	"encoding/json"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/google/uuid"
)

// SchemaVersion is the only envelope version this Worker reads and writes.
const SchemaVersion = 1

// Timestamp is a time written as RFC 3339, UTC, with milliseconds.
type Timestamp struct{ time.Time }

const timestampLayout = "2006-01-02T15:04:05.000Z07:00"

func (t Timestamp) MarshalJSON() ([]byte, error) {
	return json.Marshal(t.UTC().Format(timestampLayout))
}

func (t *Timestamp) UnmarshalJSON(b []byte) error {
	var s string
	if err := json.Unmarshal(b, &s); err != nil {
		return err
	}
	parsed, err := time.Parse(time.RFC3339Nano, s)
	if err != nil {
		return err
	}
	t.Time = parsed
	return nil
}

type Envelope struct {
	MessageID     string          `json:"messageId"`
	Type          string          `json:"type"`
	SchemaVersion int             `json:"schemaVersion"`
	OccurredAt    Timestamp       `json:"occurredAt"`
	Traceparent   string          `json:"traceparent,omitempty"`
	Attempt       int             `json:"attempt"`
	Data          json.RawMessage `json:"data"`
}

// New wraps data in a first-attempt envelope with a fresh UUID v7.
func New(typ string, data any) (Envelope, error) {
	id, err := uuid.NewV7()
	if err != nil {
		return Envelope{}, err
	}
	raw, err := json.Marshal(data)
	if err != nil {
		return Envelope{}, fmt.Errorf("encode %s data: %w", typ, err)
	}
	return Envelope{
		MessageID:     id.String(),
		Type:          typ,
		SchemaVersion: SchemaVersion,
		OccurredAt:    Timestamp{time.Now()},
		Attempt:       1,
		Data:          raw,
	}, nil
}

// Decode reads an envelope of type typ and checks it against the contract;
// the caller decodes Data.
func Decode(body []byte, typ string) (Envelope, error) {
	var e Envelope
	if err := json.Unmarshal(body, &e); err != nil {
		return Envelope{}, fmt.Errorf("invalid envelope: %w", err)
	}
	if _, err := uuid.Parse(e.MessageID); err != nil {
		return Envelope{}, fmt.Errorf("invalid messageId %q", e.MessageID)
	}
	switch {
	case e.Type != typ:
		return Envelope{}, fmt.Errorf("type %q, expected %q", e.Type, typ)
	case e.SchemaVersion != SchemaVersion:
		return Envelope{}, fmt.Errorf("unsupported schemaVersion %d", e.SchemaVersion)
	case e.OccurredAt.IsZero():
		return Envelope{}, errors.New("missing occurredAt")
	case e.Attempt < 1:
		return Envelope{}, fmt.Errorf("attempt must be at least 1, got %d", e.Attempt)
	case !IsObject(e.Data):
		return Envelope{}, errors.New("data must be an object")
	}
	return e, nil
}

// IsObject reports whether raw is a JSON object.
func IsObject(raw json.RawMessage) bool {
	return bytes.HasPrefix(bytes.TrimSpace(raw), []byte("{"))
}

// NextAttempt returns body, an envelope, with its attempt raised by one, and
// that new attempt. Every other field is kept as received.
func NextAttempt(body []byte) ([]byte, int, error) {
	var fields map[string]json.RawMessage
	if err := json.Unmarshal(body, &fields); err != nil {
		return nil, 0, fmt.Errorf("invalid envelope: %w", err)
	}
	var attempt int
	if err := json.Unmarshal(fields["attempt"], &attempt); err != nil || attempt < 1 {
		return nil, 0, fmt.Errorf("invalid attempt %s", fields["attempt"])
	}
	attempt++
	fields["attempt"] = json.RawMessage(strconv.Itoa(attempt))
	out, err := json.Marshal(fields)
	if err != nil {
		return nil, 0, err
	}
	return out, attempt, nil
}
