package polls_test

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"testing"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
	"github.com/rayan-ouer/Area/backend/worker/internal/polls"
)

type pollIn struct{}
type pollOut struct {
	X int `json:"x" area:"label=ai.poll.x"`
}

type okTrigger struct{}

func (okTrigger) Meta() sharednode.Meta {
	return sharednode.Meta{Type: "ai.ok", Service: "ai", Kind: sharednode.KindTrigger, Version: 1, Cardinality: sharednode.CardinalityOne}
}

func (okTrigger) PollInterval() time.Duration { return sharednode.DefaultPollInterval }

func (okTrigger) Poll(_ context.Context, _ pollIn, cursor string) ([]sharednode.TriggerEvent[pollOut], string, error) {
	return []sharednode.TriggerEvent[pollOut]{{Key: "k1"}}, cursor, nil
}

type failTrigger struct{}

func (failTrigger) Meta() sharednode.Meta {
	return sharednode.Meta{Type: "ai.fail", Service: "ai", Kind: sharednode.KindTrigger, Version: 1, Cardinality: sharednode.CardinalityOne}
}

func (failTrigger) PollInterval() time.Duration { return sharednode.DefaultPollInterval }

func (failTrigger) Poll(context.Context, pollIn, string) ([]sharednode.TriggerEvent[pollOut], string, error) {
	return nil, "", errors.New("down")
}

func testRegistry(t *testing.T) *sharednode.Registry {
	t.Helper()
	r := sharednode.NewRegistry()
	r.AddService(sharednode.Service{ID: "ai", Auth: sharednode.AuthNone})
	sharednode.RegisterTrigger(r, func(sharednode.NodeContext) sharednode.TriggerNode[pollIn, pollOut] { return okTrigger{} })
	sharednode.RegisterTrigger(r, func(sharednode.NodeContext) sharednode.TriggerNode[pollIn, pollOut] { return failTrigger{} })
	if err := r.Err(); err != nil {
		t.Fatal(err)
	}
	return r
}

func TestDecodeTriggerPoll(t *testing.T) {
	env, err := message.New(polls.TypeTriggerPoll, polls.TriggerPollData{
		SubscriptionID: 1,
		Version:        1,
		Type:           "ai.ok",
		Config:         json.RawMessage(`{}`),
	})
	if err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(env)
	if _, err := polls.Decode(body); err != nil {
		t.Fatal(err)
	}
}

type recordPub struct {
	last amqp.Publishing
}

func (r *recordPub) Publish(_ context.Context, _, _ string, _ bool, msg amqp.Publishing) error {
	r.last = msg
	return nil
}

func (r *recordPub) Done() <-chan struct{} { return make(chan struct{}) }

func TestHandlePollPublishesPolled(t *testing.T) {
	reg := testRegistry(t)
	pub := &recordPub{}
	c := polls.NewConsumer(reg, slog.Default())
	env, _ := message.New(polls.TypeTriggerPoll, polls.TriggerPollData{
		SubscriptionID: 9,
		Version:        2,
		Type:           "ai.ok",
		Config:         json.RawMessage(`{}`),
	})
	body, _ := json.Marshal(env)
	d := amqp.Delivery{Body: body, MessageId: env.MessageID}
	c.HandleForTest(context.Background(), pub, d)
	if len(pub.last.Body) == 0 {
		t.Fatal("expected publish")
	}
}

func TestHandlePollFailureAcked(t *testing.T) {
	reg := testRegistry(t)
	pub := &recordPub{}
	c := polls.NewConsumer(reg, slog.Default())
	env, _ := message.New(polls.TypeTriggerPoll, polls.TriggerPollData{
		SubscriptionID: 9,
		Version:        2,
		Type:           "ai.fail",
		Config:         json.RawMessage(`{}`),
	})
	body, _ := json.Marshal(env)
	acked := false
	d := amqp.Delivery{
		Body: body, MessageId: env.MessageID,
		Acknowledger: ackRecorder{ack: func(bool, bool) error { acked = true; return nil }},
	}
	c.HandleForTest(context.Background(), pub, d)
	if !acked {
		t.Fatal("expected ack on poll failure")
	}
	if len(pub.last.Body) != 0 {
		t.Fatal("should not publish")
	}
}

type ackRecorder struct{ ack func(bool, bool) error }

func (a ackRecorder) Ack(uint64, bool) error                        { return a.ack(false, false) }
func (a ackRecorder) Nack(tag uint64, multiple, requeue bool) error { return nil }
func (a ackRecorder) Reject(tag uint64, requeue bool) error         { return nil }
