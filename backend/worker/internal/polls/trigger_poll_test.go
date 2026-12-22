package polls_test

import (
	"context"
	"encoding/json"
	"errors"
	"log/slog"
	"testing"
	"time"

	"github.com/google/uuid"
	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/connector"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
	"github.com/rayan-ouer/Area/backend/worker/internal/polls"
)

const testUserID = "0193a6c4-6f2e-7c3a-9d41-2b7f0e1a5c10"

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

type credTrigger struct {
	nc sharednode.NodeContext
}

func (credTrigger) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type: "ai.cred", Service: "ai", Kind: sharednode.KindTrigger, Version: 1, Cardinality: sharednode.CardinalityOne,
		Requires: &sharednode.Requires{Connection: "github", Scopes: []string{"repo"}},
	}
}

func (credTrigger) PollInterval() time.Duration { return sharednode.DefaultPollInterval }

type ghStubIn struct{}
type ghStubOut struct {
	V string `json:"v" area:"label=github.stub.v"`
}

type ghStub struct{}

func (ghStub) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type: "github.stub", Service: "github", Kind: sharednode.KindReaction, Version: 1, Cardinality: sharednode.CardinalityOne,
		Requires: &sharednode.Requires{Connection: "github", Scopes: []string{"repo"}},
	}
}

func (ghStub) Run(context.Context, []ghStubIn) ([]ghStubOut, error) { return nil, nil }

func (ghStub) DryRun(ctx context.Context, items []ghStubIn) ([]ghStubOut, error) {
	return ghStub{}.Run(ctx, items)
}

func (t credTrigger) Poll(ctx context.Context, _ pollIn, cursor string) ([]sharednode.TriggerEvent[pollOut], string, error) {
	if t.nc.Credentials == nil {
		return nil, "", errors.New("no credentials")
	}
	if _, err := t.nc.Credentials.AccessToken(ctx); err != nil {
		return nil, "", err
	}
	return []sharednode.TriggerEvent[pollOut]{{Key: "c1"}}, cursor, nil
}

type fakeTokens struct {
	err error
}

func (f fakeTokens) AccessToken(context.Context, string, string) (connector.AccessToken, error) {
	if f.err != nil {
		return connector.AccessToken{}, f.err
	}
	return connector.AccessToken{AccessToken: "delegated"}, nil
}

func (f fakeTokens) RenewAccessToken(ctx context.Context, connectionID, userID, _ string) (connector.AccessToken, error) {
	return f.AccessToken(ctx, connectionID, userID)
}

func testRegistry(t *testing.T) *sharednode.Registry {
	t.Helper()
	r := sharednode.NewRegistry()
	r.AddService(sharednode.Service{ID: "ai", Auth: sharednode.AuthNone})
	r.AddService(sharednode.Service{ID: "github", Auth: sharednode.AuthOAuth2})
	sharednode.Register(r, func(sharednode.NodeContext) sharednode.Node[ghStubIn, ghStubOut] { return ghStub{} })
	sharednode.RegisterTrigger(r, func(sharednode.NodeContext) sharednode.TriggerNode[pollIn, pollOut] { return okTrigger{} })
	sharednode.RegisterTrigger(r, func(sharednode.NodeContext) sharednode.TriggerNode[pollIn, pollOut] { return failTrigger{} })
	sharednode.RegisterTrigger(r, func(nc sharednode.NodeContext) sharednode.TriggerNode[pollIn, pollOut] { return credTrigger{nc: nc} })
	if err := r.Err(); err != nil {
		t.Fatal(err)
	}
	return r
}

func pollData(typ string, conn *string) polls.TriggerPollData {
	return polls.TriggerPollData{
		SubscriptionID: 1,
		Version:        1,
		UserID:         testUserID,
		Type:           typ,
		Config:         json.RawMessage(`{}`),
		ConnectionID:   conn,
	}
}

func TestDecodeTriggerPoll(t *testing.T) {
	env, err := message.New(polls.TypeTriggerPoll, pollData("ai.ok", nil))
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
	c := polls.NewConsumer(reg, nil, nil, slog.Default())
	env, _ := message.New(polls.TypeTriggerPoll, pollData("ai.ok", nil))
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
	c := polls.NewConsumer(reg, nil, nil, slog.Default())
	env, _ := message.New(polls.TypeTriggerPoll, pollData("ai.fail", nil))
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

func TestHandleConnectedTriggerPoll(t *testing.T) {
	reg := testRegistry(t)
	pub := &recordPub{}
	conn := uuid.New().String()
	c := polls.NewConsumer(reg, fakeTokens{}, nil, slog.Default())
	env, _ := message.New(polls.TypeTriggerPoll, pollData("ai.cred", &conn))
	body, _ := json.Marshal(env)
	d := amqp.Delivery{Body: body, MessageId: env.MessageID}
	c.HandleForTest(context.Background(), pub, d)
	if len(pub.last.Body) == 0 {
		t.Fatal("expected publish")
	}
}

func TestHandleConnectedTriggerMissingConnectionDeadLetters(t *testing.T) {
	reg := testRegistry(t)
	pub := &recordPub{}
	c := polls.NewConsumer(reg, fakeTokens{}, nil, slog.Default())
	env, _ := message.New(polls.TypeTriggerPoll, pollData("ai.cred", nil))
	body, _ := json.Marshal(env)
	acked := false
	d := amqp.Delivery{
		Body: body, MessageId: env.MessageID,
		Acknowledger: ackRecorder{ack: func(bool, bool) error { acked = true; return nil }},
	}
	c.HandleForTest(context.Background(), pub, d)
	if !acked {
		t.Fatal("expected ack after dead letter")
	}
	if pub.last.Type == polls.TypeTriggerPolled {
		t.Fatal("must not publish trigger.polled")
	}
}

func TestHandleTokenReauthAckedWithoutPublish(t *testing.T) {
	reg := testRegistry(t)
	pub := &recordPub{}
	conn := uuid.New().String()
	c := polls.NewConsumer(reg, fakeTokens{err: connector.ErrReauthRequired}, nil, slog.Default())
	env, _ := message.New(polls.TypeTriggerPoll, pollData("ai.cred", &conn))
	body, _ := json.Marshal(env)
	acked := false
	d := amqp.Delivery{
		Body: body, MessageId: env.MessageID,
		Acknowledger: ackRecorder{ack: func(bool, bool) error { acked = true; return nil }},
	}
	c.HandleForTest(context.Background(), pub, d)
	if !acked {
		t.Fatal("expected ack")
	}
	if len(pub.last.Body) != 0 {
		t.Fatal("should not publish")
	}
}

type ackRecorder struct{ ack func(bool, bool) error }

func (a ackRecorder) Ack(uint64, bool) error                        { return a.ack(false, false) }
func (a ackRecorder) Nack(tag uint64, multiple, requeue bool) error { return nil }
func (a ackRecorder) Reject(tag uint64, requeue bool) error         { return nil }
