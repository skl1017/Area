package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"strings"
	"testing"

	amqp "github.com/rabbitmq/amqp091-go"
)

// ack records how a delivery was settled.
type ack struct{ acked, nacked, requeued bool }

func (a *ack) Ack(uint64, bool) error { a.acked = true; return nil }

func (a *ack) Nack(_ uint64, _ bool, requeue bool) error {
	a.nacked, a.requeued = true, requeue
	return nil
}

func (a *ack) Reject(_ uint64, requeue bool) error { return a.Nack(0, false, requeue) }

type sent struct {
	exchange, key string
	msg           amqp.Publishing
}

// fakePublisher keeps every publish; its fields are those of the last one.
type fakePublisher struct {
	err           error
	exchange, key string
	mandatory     bool
	msg           amqp.Publishing
	published     bool
	all           []sent
}

func (p *fakePublisher) Publish(_ context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error {
	if p.err != nil {
		return p.err
	}
	p.exchange, p.key, p.mandatory, p.msg, p.published = exchange, key, mandatory, msg, true
	p.all = append(p.all, sent{exchange, key, msg})
	return nil
}

func (p *fakePublisher) Done() <-chan struct{} { return nil }

// The job workflow-service publishes (WorkflowTestRunner), example of
// doc/api/v0/jobs.asyncapi.yaml.
const validJob = `{
  "messageId": "0193a6f0-7c1e-7a11-9d0e-6f1c2b3a4d5f",
  "type": "workflow.run",
  "schemaVersion": 1,
  "occurredAt": "2026-12-08T10:00:00.000Z",
  "attempt": 1,
  "data": {
    "runId": "0193a6f0-7c1e-7a11-9d0e-000000000001",
    "workflowId": "3f1b8c2e-1d4a-4b6f-9a2c-5e7d8f9a0b1c",
    "version": 3,
    "userId": "8a2d4e6f-0b1c-4d3e-8f5a-6b7c8d9e0f1a",
    "mode": "test",
    "triggerEvent": {
      "key": "test:0193a6f0-7c1e-7a11-9d0e-000000000001",
      "occurredAt": "2026-12-08T10:00:00.000Z",
      "data": {"title": "Login broken"}
    }
  }
}`

func deliver(t *testing.T, handler Handler, pub *fakePublisher, body string) *ack {
	t.Helper()
	return deliverCtx(context.Background(), t, handler, pub, body)
}

func deliverCtx(ctx context.Context, t *testing.T, handler Handler, pub *fakePublisher, body string) *ack {
	t.Helper()
	a := &ack{}
	c := NewConsumer(handler, 1, slog.New(slog.NewTextHandler(io.Discard, nil)))
	c.handle(ctx, pub, amqp.Delivery{
		Acknowledger: a,
		MessageId:    "m1",
		Headers:      amqp.Table{"x-other": "kept"},
		Body:         []byte(body),
	})
	return a
}

func ok(context.Context, Publisher, Job) error { return nil }

func TestValidJobIsAcked(t *testing.T) {
	var got Job
	handler := func(_ context.Context, _ Publisher, j Job) error { got = j; return nil }
	pub := &fakePublisher{}
	a := deliver(t, handler, pub, validJob)

	if !a.acked || a.nacked || pub.published {
		t.Errorf("settled %+v, published %v: want acked only", a, pub.published)
	}
	if got.Run.RunID != "0193a6f0-7c1e-7a11-9d0e-000000000001" || got.Run.Version != 3 || got.Run.Mode != "test" {
		t.Errorf("handler got %+v", got.Run)
	}
	if string(got.Run.TriggerEvent.Data) != `{"title": "Login broken"}` {
		t.Errorf("trigger data = %s", got.Run.TriggerEvent.Data)
	}
}

func TestInvalidJobGoesToDead(t *testing.T) {
	bodies := map[string]string{
		"broken JSON":    "{",
		"wrong type":     strings.Replace(validJob, `"type": "workflow.run"`, `"type": "trigger.poll"`, 1),
		"bad run id":     strings.Replace(validJob, `"runId": "0193a6f0-7c1e-7a11-9d0e-000000000001"`, `"runId": "x"`, 1),
		"version zero":   strings.Replace(validJob, `"version": 3`, `"version": 0`, 1),
		"unknown mode":   strings.Replace(validJob, `"mode": "test"`, `"mode": "dry"`, 1),
		"trigger data":   strings.Replace(validJob, `"data": {"title": "Login broken"}`, `"data": "text"`, 1),
		"no trigger key": strings.Replace(validJob, `"key": "test:0193a6f0-7c1e-7a11-9d0e-000000000001",`, ``, 1),
	}
	for name, body := range bodies {
		t.Run(name, func(t *testing.T) {
			if body == validJob {
				t.Fatal("the replacement did not apply")
			}
			called := false
			handler := func(context.Context, Publisher, Job) error { called = true; return nil }
			pub := &fakePublisher{}
			a := deliver(t, handler, pub, body)

			if called {
				t.Error("handler called on an invalid job")
			}
			if !a.acked || a.nacked {
				t.Errorf("settled %+v: want acked after the move to q.dead", a)
			}
			if pub.exchange != "area.dlx" || pub.key != "q.dead" || !pub.mandatory || string(pub.msg.Body) != body {
				t.Errorf("published %q to %s/%s, want the original body on area.dlx/q.dead", pub.msg.Body, pub.exchange, pub.key)
			}
			if pub.msg.Headers["x-area-error"] == "" || pub.msg.Headers["x-other"] != "kept" || pub.msg.MessageId != "m1" {
				t.Errorf("headers %v, message id %q", pub.msg.Headers, pub.msg.MessageId)
			}
		})
	}
}

func fail(context.Context, Publisher, Job) error { return errors.New("boom") }

func onAttempt(n int) string {
	return strings.Replace(validJob, `"attempt": 1`, fmt.Sprintf(`"attempt": %d`, n), 1)
}

// A failed job waits 5 s, 30 s, then 5 min, and comes back to q.workflow.run
// through its CC (ARCHITECTURE.md, "Retries et q.dead").
func TestFailedJobIsRetried(t *testing.T) {
	for attempt, queue := range map[int]string{1: "q.retry.5s", 2: "q.retry.30s", 3: "q.retry.5m"} {
		t.Run(queue, func(t *testing.T) {
			pub := &fakePublisher{}
			a := deliver(t, fail, pub, onAttempt(attempt))

			if !a.acked || a.nacked || pub.exchange != "area.retry" || pub.key != queue || !pub.mandatory {
				t.Fatalf("settled %+v, published to %s/%s", a, pub.exchange, pub.key)
			}
			if cc, _ := pub.msg.Headers["CC"].([]any); len(cc) != 1 || cc[0] != "q.workflow.run" {
				t.Errorf("CC = %v", pub.msg.Headers["CC"])
			}
			if pub.msg.Headers["x-area-error"] != "boom" || pub.msg.Headers["x-other"] != nil || pub.msg.MessageId != "m1" {
				t.Errorf("headers %v, message id %q", pub.msg.Headers, pub.msg.MessageId)
			}
			job, err := Decode(pub.msg.Body)
			if err != nil {
				t.Fatal(err)
			}
			if job.Envelope.Attempt != attempt+1 || job.Envelope.MessageID != "0193a6f0-7c1e-7a11-9d0e-6f1c2b3a4d5f" ||
				job.Run.RunID != "0193a6f0-7c1e-7a11-9d0e-000000000001" || string(job.Run.TriggerEvent.Data) != `{"title":"Login broken"}` {
				t.Errorf("retried job = %+v", job)
			}
		})
	}
}

func TestFailedJobGoesToDeadAfterTheLastRetry(t *testing.T) {
	body := onAttempt(4)
	pub := &fakePublisher{}
	a := &ack{}
	NewConsumer(fail, 1, slog.New(slog.NewTextHandler(io.Discard, nil))).handle(context.Background(), pub, amqp.Delivery{
		Acknowledger: a,
		MessageId:    "m1",
		Headers:      amqp.Table{"CC": []any{"q.workflow.run"}, "x-other": "kept"},
		Body:         []byte(body),
	})

	if !a.acked || a.nacked || pub.exchange != "area.dlx" || pub.key != "q.dead" || string(pub.msg.Body) != body {
		t.Errorf("settled %+v, published to %s/%s", a, pub.exchange, pub.key)
	}
	if pub.msg.Headers["x-area-error"] != "boom" || pub.msg.Headers["x-other"] != "kept" {
		t.Errorf("headers = %v", pub.msg.Headers)
	}
	if _, cc := pub.msg.Headers["CC"]; cc {
		t.Error("the CC of the retry would send the job back to q.workflow.run")
	}
}

func TestUnconfirmedRetryIsRequeued(t *testing.T) {
	pub := &fakePublisher{err: errors.New("nacked")}
	a := deliver(t, fail, pub, validJob)

	if a.acked || !a.nacked || !a.requeued {
		t.Errorf("settled %+v: want nack with requeue", a)
	}
}

// One bad job never takes the Worker down: a panic sends it to q.dead.
func TestPanickingJobGoesToDead(t *testing.T) {
	handler := func(context.Context, Publisher, Job) error { panic("nil map") }
	pub := &fakePublisher{}
	a := deliver(t, handler, pub, validJob)

	if !a.acked || a.nacked || pub.key != "q.dead" {
		t.Errorf("settled %+v, published to %q", a, pub.key)
	}
	if pub.msg.Headers["x-area-error"] != "panic: nil map" {
		t.Errorf("x-area-error = %v", pub.msg.Headers["x-area-error"])
	}
}

// A job cancelled because the session was lost is left to redelivery, not
// sent to q.dead.
func TestCancelledJobIsNotSettled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	handler := func(ctx context.Context, _ Publisher, _ Job) error { cancel(); return ctx.Err() }
	pub := &fakePublisher{}
	a := deliverCtx(ctx, t, handler, pub, validJob)

	if a.acked || a.nacked || pub.published {
		t.Errorf("settled %+v, published %v: want nothing", a, pub.published)
	}
}

// A message never disappears: if q.dead does not confirm, it goes back to
// its queue.
func TestUnconfirmedDeadLetterIsRequeued(t *testing.T) {
	pub := &fakePublisher{err: errors.New("nacked")}
	a := deliver(t, ok, pub, "{")

	if a.acked || !a.nacked || !a.requeued {
		t.Errorf("settled %+v: want nack with requeue", a)
	}
}

func TestDecodeKeepsTheEnvelope(t *testing.T) {
	job, err := Decode([]byte(validJob))
	if err != nil {
		t.Fatal(err)
	}
	if job.Envelope.MessageID != "0193a6f0-7c1e-7a11-9d0e-6f1c2b3a4d5f" || job.Envelope.Attempt != 1 {
		t.Errorf("envelope = %+v", job.Envelope)
	}
	if !json.Valid(job.Envelope.Data) {
		t.Error("data is not kept as JSON")
	}
}
