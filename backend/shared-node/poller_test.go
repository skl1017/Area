package sharednode

import (
	"context"
	"encoding/json"
	"testing"
	"time"
)

type pollIn struct{}
type pollOut struct {
	N int `json:"n" area:"label=ai.poll.n"`
}

type fakePollTrigger struct{}

func (fakePollTrigger) Meta() Meta {
	return Meta{Type: "ai.poll_me", Service: "ai", Kind: KindTrigger, Version: 1, Cardinality: CardinalityOne}
}

func (fakePollTrigger) PollInterval() time.Duration { return DefaultPollInterval }

func (n fakePollTrigger) Poll(_ context.Context, _ pollIn, cursor string) ([]TriggerEvent[pollOut], string, error) {
	if cursor == "" {
		return nil, "start", nil
	}
	return []TriggerEvent[pollOut]{{Key: "ev-1", Data: pollOut{N: 1}}}, "start", nil
}

func TestRegistryTriggerPoll(t *testing.T) {
	r := NewRegistry()
	r.AddService(Service{ID: "ai", Auth: AuthNone})
	RegisterTrigger(r, func(NodeContext) TriggerNode[pollIn, pollOut] { return fakePollTrigger{} })
	if err := r.Err(); err != nil {
		t.Fatal(err)
	}
	p, ok := r.Trigger("ai.poll_me")
	if !ok {
		t.Fatal("missing trigger")
	}
	_, cursor, err := p.Poll(context.Background(), NodeContext{}, json.RawMessage(`{}`), "")
	if err != nil || cursor != "start" {
		t.Fatalf("baseline cursor=%q err=%v", cursor, err)
	}
	events, _, err := p.Poll(context.Background(), NodeContext{}, json.RawMessage(`{}`), "start")
	if err != nil || len(events) != 1 || events[0].Key != "ev-1" {
		t.Fatalf("events=%+v err=%v", events, err)
	}
}
