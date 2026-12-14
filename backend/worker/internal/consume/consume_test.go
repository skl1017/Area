package consume

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"testing"

	amqp "github.com/rabbitmq/amqp091-go"
)

type ack struct{ acked, nacked, requeued bool }

func (a *ack) Ack(uint64, bool) error { a.acked = true; return nil }

func (a *ack) Nack(_ uint64, _ bool, requeue bool) error {
	a.nacked, a.requeued = true, requeue
	return nil
}

func (a *ack) Reject(_ uint64, requeue bool) error { return a.Nack(0, false, requeue) }

type fakePublisher struct {
	n             int
	exchange, key string
	msg           amqp.Publishing
	// failExchange fails the publications to that exchange.
	failExchange string
}

func (p *fakePublisher) Publish(_ context.Context, exchange, key string, _ bool, msg amqp.Publishing) error {
	if exchange == p.failExchange {
		return errors.New("confirm timeout")
	}
	p.n++
	p.exchange, p.key, p.msg = exchange, key, msg
	return nil
}

func (p *fakePublisher) Done() <-chan struct{} { return nil }

var discard = slog.New(slog.NewTextHandler(io.Discard, nil))

// The broker's own trace of a past trip through a retry queue is not copied:
// the new trip records its own.
func TestRetryDropsTheDeathHeaders(t *testing.T) {
	pub := &fakePublisher{}
	a := &ack{}
	d := amqp.Delivery{Acknowledger: a, Body: []byte(`{"attempt":2}`), Headers: amqp.Table{
		"x-death": []any{}, "x-first-death-queue": "q.retry.5s", "x-last-death-reason": "expired",
		"x-area-error": "old", "CC": []any{"q.other"}, "x-other": "kept",
	}}
	if !Retry(context.Background(), pub, d, "q.workflow.run", errors.New("boom"), discard) {
		t.Fatal("attempt 2 has a retry left")
	}
	h := pub.msg.Headers
	if _, ok := h["x-death"]; ok {
		t.Errorf("headers = %v", h)
	}
	if _, ok := h["x-first-death-queue"]; ok {
		t.Errorf("headers = %v", h)
	}
	if _, ok := h["x-last-death-reason"]; ok {
		t.Errorf("headers = %v", h)
	}
	if h["x-area-error"] != "boom" || h["x-other"] != "kept" || h["CC"].([]any)[0] != "q.workflow.run" {
		t.Errorf("headers = %v", h)
	}
	if pub.exchange != "area.retry" || pub.key != "q.retry.30s" || string(pub.msg.Body) != `{"attempt":3}` || !a.acked {
		t.Errorf("published %s to %s/%s, settled %+v", pub.msg.Body, pub.exchange, pub.key, a)
	}
}

func TestRetryLeavesTheLastAttemptToTheCaller(t *testing.T) {
	pub := &fakePublisher{}
	a := &ack{}
	if Retry(context.Background(), pub, amqp.Delivery{Acknowledger: a, Body: []byte(`{"attempt":4}`)}, "q", errors.New("boom"), discard) {
		t.Fatal("attempt 4 has no retry left")
	}
	if pub.n != 0 || a.acked || a.nacked {
		t.Errorf("published %d, settled %+v: want nothing", pub.n, a)
	}
}

// A body that cannot carry a new attempt goes to q.dead, not back in a loop.
func TestRetryOfAnUnreadableBody(t *testing.T) {
	pub := &fakePublisher{}
	a := &ack{}
	if !Retry(context.Background(), pub, amqp.Delivery{Acknowledger: a, Body: []byte(`{`)}, "q", errors.New("boom"), discard) {
		t.Fatal("not settled")
	}
	if pub.key != "q.dead" || !a.acked {
		t.Errorf("published to %s, settled %+v", pub.key, a)
	}
}

// A message back from a retry queue still carries its CC: q.dead must not
// route a copy back to the queue it names.
func TestDeadLetterDropsTheRoutingHeaders(t *testing.T) {
	pub := &fakePublisher{}
	a := &ack{}
	DeadLetter(context.Background(), pub, amqp.Delivery{Acknowledger: a, Body: []byte(`{}`), Headers: amqp.Table{
		"CC": []any{"q.workflow.run"}, "BCC": []any{"q.x"}, "x-death": []any{}, "x-other": "kept",
	}}, errors.New("boom"), discard)

	h := pub.msg.Headers
	_, cc := h["CC"]
	_, bcc := h["BCC"]
	_, death := h["x-death"]
	if cc || bcc || death || h["x-other"] != "kept" || h["x-area-error"] != "boom" {
		t.Errorf("headers = %v", h)
	}
	if pub.exchange != "area.dlx" || pub.key != "q.dead" || !a.acked {
		t.Errorf("published to %s/%s, settled %+v", pub.exchange, pub.key, a)
	}
}

// An unconfirmed retry may have been routed all the same: the original goes
// to q.dead, never back to its queue beside a live copy.
func TestUnconfirmedRetryGoesToDead(t *testing.T) {
	pub := &fakePublisher{failExchange: "area.retry"}
	a := &ack{}
	settled := Retry(context.Background(), pub, amqp.Delivery{Acknowledger: a, Body: []byte(`{"attempt":1}`)}, "q", errors.New("boom"), discard)
	if !settled || pub.key != "q.dead" || !a.acked || a.nacked {
		t.Errorf("settled %v, published to %s, ack %+v", settled, pub.key, a)
	}
	if string(pub.msg.Body) != `{"attempt":1}` {
		t.Errorf("q.dead got %s, want the original body", pub.msg.Body)
	}
}
