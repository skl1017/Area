package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"slices"
	"strings"
	"testing"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
)

// ack records how a delivery was settled.
type ack struct{ acked, nacked, requeued bool }

func (a *ack) Ack(uint64, bool) error { a.acked = true; return nil }

func (a *ack) Nack(_ uint64, _ bool, requeue bool) error {
	a.nacked, a.requeued = true, requeue
	return nil
}

func (a *ack) Reject(_ uint64, requeue bool) error { return a.Nack(0, false, requeue) }

type publication struct {
	exchange, key string
	mandatory     bool
	msg           amqp.Publishing
}

// fakePublisher records every publication; the fields after all are those of
// the last one.
type fakePublisher struct {
	err error
	// failKey, if set, fails only the publications with that routing key.
	failKey       string
	all           []publication
	exchange, key string
	mandatory     bool
	msg           amqp.Publishing
	published     bool
}

func (p *fakePublisher) Publish(_ context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error {
	if p.err != nil && (p.failKey == "" || p.failKey == key) {
		return p.err
	}
	p.all = append(p.all, publication{exchange, key, mandatory, msg})
	p.exchange, p.key, p.mandatory, p.msg, p.published = exchange, key, mandatory, msg, true
	return nil
}

// keys lists the exchange/key of every publication, in order.
func (p *fakePublisher) keys() []string {
	var out []string
	for _, x := range p.all {
		out = append(out, x.exchange+"/"+x.key)
	}
	return out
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

func ok(context.Context, publisher, Job) error { return nil }

func TestValidJobIsAcked(t *testing.T) {
	var got Job
	handler := func(_ context.Context, _ publisher, j Job) error { got = j; return nil }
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
			handler := func(context.Context, publisher, Job) error { called = true; return nil }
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

func withAttempt(attempt int) string {
	return strings.Replace(validJob, `"attempt": 1`, fmt.Sprintf(`"attempt": %d`, attempt), 1)
}

// A failed job goes through q.retry.5s, q.retry.30s then q.retry.5m
// (ARCHITECTURE.md, "Retries et q.dead"), back to q.workflow.run.
func TestFailedJobIsRetried(t *testing.T) {
	for attempt, queue := range map[int]string{1: "q.retry.5s", 2: "q.retry.30s", 3: "q.retry.5m"} {
		t.Run(queue, func(t *testing.T) {
			handler := func(context.Context, publisher, Job) error { return errors.New("boom") }
			pub := &fakePublisher{}
			body := withAttempt(attempt)
			a := deliver(t, handler, pub, body)

			if !a.acked || a.nacked || len(pub.all) != 1 {
				t.Fatalf("settled %+v, published %v: want one retry, then ack", a, pub.keys())
			}
			if pub.exchange != "area.retry" || pub.key != queue || !pub.mandatory {
				t.Errorf("published to %s/%s (mandatory %v)", pub.exchange, pub.key, pub.mandatory)
			}
			cc, _ := pub.msg.Headers["CC"].([]any)
			if len(cc) != 1 || cc[0] != "q.workflow.run" {
				t.Errorf("CC = %#v, want [q.workflow.run]", pub.msg.Headers["CC"])
			}
			if pub.msg.Headers["x-area-error"] != "boom" || pub.msg.Headers["x-other"] != "kept" || pub.msg.MessageId != "m1" {
				t.Errorf("headers %v, message id %q", pub.msg.Headers, pub.msg.MessageId)
			}
			job, err := Decode(pub.msg.Body)
			if err != nil {
				t.Fatalf("retried body: %v", err)
			}
			if job.Envelope.Attempt != attempt+1 || job.Envelope.MessageID != "0193a6f0-7c1e-7a11-9d0e-6f1c2b3a4d5f" ||
				job.Run.RunID != "0193a6f0-7c1e-7a11-9d0e-000000000001" {
				t.Errorf("retried envelope = %+v, run = %+v", job.Envelope, job.Run)
			}
		})
	}
}

func decodeEvent(t *testing.T, body []byte) (typ string, data map[string]any) {
	t.Helper()
	var env struct {
		Type string         `json:"type"`
		Data map[string]any `json:"data"`
	}
	if err := json.Unmarshal(body, &env); err != nil {
		t.Fatal(err)
	}
	return env.Type, env.Data
}

// Past its last retry, the run ends failed, then the job goes to q.dead.
func TestJobGivesUpAfterTheLastRetry(t *testing.T) {
	cause := &engine.RunError{NodeID: "node_1", Code: "TIMEOUT", Message: "node exceeded 30s"}
	handler := func(context.Context, publisher, Job) error { return fmt.Errorf("run: %w", cause) }
	pub := &fakePublisher{}
	a := deliver(t, handler, pub, withAttempt(4))

	if !a.acked || a.nacked {
		t.Errorf("settled %+v: want acked after q.dead", a)
	}
	if want := []string{"area.events/run.finished", "area.dlx/q.dead"}; !slices.Equal(pub.keys(), want) {
		t.Fatalf("published %v, want %v", pub.keys(), want)
	}
	typ, data := decodeEvent(t, pub.all[0].msg.Body)
	errObj, _ := data["error"].(map[string]any)
	if typ != "run.finished" || data["status"] != "failed" || errObj["nodeId"] != "node_1" || errObj["code"] != "TIMEOUT" {
		t.Errorf("run.finished data = %v", data)
	}
	if pub.msg.Headers["x-area-error"] != "run: TIMEOUT: node exceeded 30s" {
		t.Errorf("x-area-error = %v", pub.msg.Headers["x-area-error"])
	}
}

func TestGiveUpWithoutRunError(t *testing.T) {
	handler := func(context.Context, publisher, Job) error { return errors.New("workflow-service down") }
	pub := &fakePublisher{}
	deliver(t, handler, pub, withAttempt(5))

	_, data := decodeEvent(t, pub.all[0].msg.Body)
	errObj, _ := data["error"].(map[string]any)
	if errObj["code"] != "RETRIES_EXHAUSTED" || errObj["nodeId"] != nil || errObj["message"] != "workflow-service down" {
		t.Errorf("error = %v", errObj)
	}
}

// A run that cannot be marked failed still goes to q.dead: a requeue would
// run it again at once.
func TestUnconfirmedRunFinishedStillGoesToDead(t *testing.T) {
	handler := func(context.Context, publisher, Job) error { return errors.New("boom") }
	pub := &fakePublisher{err: errors.New("nacked"), failKey: "run.finished"}
	a := deliver(t, handler, pub, withAttempt(4))

	if !a.acked || a.nacked || !slices.Equal(pub.keys(), []string{"area.dlx/q.dead"}) {
		t.Errorf("settled %+v, published %v: want q.dead, then ack", a, pub.keys())
	}
	if h, _ := pub.msg.Headers["x-area-error"].(string); !strings.Contains(h, "run.finished not confirmed") {
		t.Errorf("x-area-error = %q", h)
	}
}

// Once a reaction succeeded, the job is not retried (no checkpoint before
// T132): the run ends failed at once.
func TestActedJobIsNotRetried(t *testing.T) {
	handler := func(context.Context, publisher, Job) error {
		return &errActed{&engine.RunError{NodeID: "b", Code: "UPSTREAM_DOWN", Message: "503"}}
	}
	pub := &fakePublisher{}
	a := deliver(t, handler, pub, validJob)

	if !a.acked || !slices.Equal(pub.keys(), []string{"area.events/run.finished", "area.dlx/q.dead"}) {
		t.Fatalf("settled %+v, published %v", a, pub.keys())
	}
	_, data := decodeEvent(t, pub.all[0].msg.Body)
	if errObj, _ := data["error"].(map[string]any); errObj["nodeId"] != "b" || errObj["code"] != "UPSTREAM_DOWN" {
		t.Errorf("run.finished error = %v", data["error"])
	}
}

// A run that is over but whose run.finished was not confirmed is retried when
// nothing acted, and never reported failed.
func TestRunOverWithoutRunFinished(t *testing.T) {
	over := &errRunOver{errors.New("publish run.finished: nacked")}
	pub := &fakePublisher{}
	a := deliver(t, func(context.Context, publisher, Job) error { return over }, pub, validJob)
	if !a.acked || !slices.Equal(pub.keys(), []string{"area.retry/q.retry.5s"}) {
		t.Errorf("nothing acted: settled %+v, published %v, want a retry", a, pub.keys())
	}

	pub = &fakePublisher{}
	a = deliver(t, func(context.Context, publisher, Job) error { return &errActed{over} }, pub, validJob)
	if !a.acked || !slices.Equal(pub.keys(), []string{"area.dlx/q.dead"}) {
		t.Errorf("acted: settled %+v, published %v, want q.dead without run.finished", a, pub.keys())
	}

	pub = &fakePublisher{}
	a = deliver(t, func(context.Context, publisher, Job) error { return over }, pub, withAttempt(4))
	if !a.acked || !slices.Equal(pub.keys(), []string{"area.dlx/q.dead"}) {
		t.Errorf("last attempt: settled %+v, published %v, want q.dead without run.finished", a, pub.keys())
	}
}

func TestUnconfirmedRetryGoesToDead(t *testing.T) {
	handler := func(context.Context, publisher, Job) error { return errors.New("boom") }
	pub := &fakePublisher{err: errors.New("nacked"), failKey: "q.retry.5s"}
	a := deliver(t, handler, pub, validJob)

	if !a.acked || a.nacked || !slices.Equal(pub.keys(), []string{"area.dlx/q.dead"}) {
		t.Errorf("settled %+v, published %v: want q.dead, never a requeue", a, pub.keys())
	}
}

// Nothing reaches q.dead at all: the job is requeued rather than lost.
func TestNoPublicationAtAllIsRequeued(t *testing.T) {
	handler := func(context.Context, publisher, Job) error { return errors.New("boom") }
	pub := &fakePublisher{err: errors.New("channel closed")}
	a := deliver(t, handler, pub, validJob)

	if a.acked || !a.nacked || !a.requeued {
		t.Errorf("settled %+v: want nack with requeue", a)
	}
}

// One bad job never takes the Worker down: a panic ends the run failed and
// sends the job to q.dead, without retry.
func TestPanickingJobGoesToDead(t *testing.T) {
	handler := func(context.Context, publisher, Job) error { panic("nil map") }
	pub := &fakePublisher{}
	a := deliver(t, handler, pub, validJob)

	if !a.acked || a.nacked || pub.key != "q.dead" {
		t.Errorf("settled %+v, published to %q", a, pub.key)
	}
	if want := []string{"area.events/run.finished", "area.dlx/q.dead"}; !slices.Equal(pub.keys(), want) {
		t.Errorf("published %v, want %v", pub.keys(), want)
	}
	_, data := decodeEvent(t, pub.all[0].msg.Body)
	if errObj, _ := data["error"].(map[string]any); errObj["code"] != "WORKER_PANIC" {
		t.Errorf("run.finished error = %v", data["error"])
	}
	if pub.msg.Headers["x-area-error"] != "panic: nil map" {
		t.Errorf("x-area-error = %v", pub.msg.Headers["x-area-error"])
	}
}

// A job cancelled because the session was lost is left to redelivery, not
// sent to q.dead.
func TestCancelledJobIsNotSettled(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	handler := func(ctx context.Context, _ publisher, _ Job) error { cancel(); return ctx.Err() }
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
