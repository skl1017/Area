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
}

func (p *fakePublisher) Publish(_ context.Context, exchange, key string, _ bool, msg amqp.Publishing) error {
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
