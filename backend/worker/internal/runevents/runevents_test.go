package runevents

import (
	"context"
	"encoding/json"
	"errors"
	"maps"
	"slices"
	"strings"
	"testing"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
)

type sent struct {
	exchange, key string
	mandatory     bool
	msg           amqp.Publishing
}

type fakePublisher struct {
	err  error
	sent []sent
}

func (p *fakePublisher) Publish(_ context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error {
	if p.err != nil {
		return p.err
	}
	p.sent = append(p.sent, sent{exchange, key, mandatory, msg})
	return nil
}

var run = Run{
	RunID:           "0193a6f0-7c1e-7a11-9d0e-000000000002",
	WorkflowID:      "3f1b8c2e-1d4a-4b6f-9a2c-5e7d8f9a0b1c",
	WorkflowVersion: 3,
	UserID:          "8a2d4e6f-0b1c-4d3e-8f5a-6b7c8d9e0f1a",
	Mode:            "live",
}

type envelope struct {
	MessageID     string         `json:"messageId"`
	Type          string         `json:"type"`
	SchemaVersion int            `json:"schemaVersion"`
	OccurredAt    string         `json:"occurredAt"`
	Traceparent   string         `json:"traceparent"`
	Attempt       int            `json:"attempt"`
	Data          map[string]any `json:"data"`
}

// last decodes the last event and checks what every event shares: routing,
// envelope and the exact keys of its data (required, additionalProperties:
// false in doc/api/v0/run.asyncapi.yaml).
func last(t *testing.T, p *fakePublisher, typ string, keys ...string) map[string]any {
	t.Helper()
	if len(p.sent) == 0 {
		t.Fatal("nothing published")
	}
	s := p.sent[len(p.sent)-1]
	if s.exchange != "area.events" || s.key != typ || s.mandatory || s.msg.Type != typ {
		t.Errorf("published to %s/%s (mandatory %v, type %q)", s.exchange, s.key, s.mandatory, s.msg.Type)
	}
	var env envelope
	if err := json.Unmarshal(s.msg.Body, &env); err != nil {
		t.Fatal(err)
	}
	if env.Type != typ || env.SchemaVersion != 1 || env.Attempt != 1 || env.MessageID != s.msg.MessageId || env.MessageID == "" {
		t.Errorf("envelope = %+v", env)
	}
	if _, err := time.Parse(time.RFC3339, env.OccurredAt); err != nil || !strings.HasSuffix(env.OccurredAt, "Z") {
		t.Errorf("occurredAt = %q", env.OccurredAt)
	}
	got := slices.Sorted(maps.Keys(env.Data))
	slices.Sort(keys)
	if !slices.Equal(got, keys) {
		t.Errorf("%s data keys = %v, want %v", typ, got, keys)
	}
	return env.Data
}

var runKeys = []string{"runId", "workflowId", "workflowVersion", "userId", "mode"}

func TestRunStarted(t *testing.T) {
	p := &fakePublisher{}
	e := New(p, run, "123456:opened", 2, "00-trace-01")
	steps := []engine.Step{
		{NodeID: "trigger", Type: "github.issue_opened", Position: 0},
		{NodeID: "node_1", Type: "discord.send_message", Position: 1},
	}
	if err := e.RunStarted(context.Background(), steps); err != nil {
		t.Fatal(err)
	}
	data := last(t, p, "run.started", append(slices.Clone(runKeys), "triggerEventKey", "startedAt", "steps")...)
	if data["runId"] != run.RunID || data["workflowVersion"] != float64(3) || data["mode"] != "live" ||
		data["triggerEventKey"] != "123456:opened" {
		t.Errorf("data = %v", data)
	}
	plan, _ := data["steps"].([]any)
	if len(plan) != 2 {
		t.Fatalf("steps = %v", data["steps"])
	}
	if s := plan[1].(map[string]any); s["nodeId"] != "node_1" || s["nodeType"] != "discord.send_message" || s["position"] != float64(1) || len(s) != 3 {
		t.Errorf("steps[1] = %v", s)
	}
	var env envelope
	_ = json.Unmarshal(p.sent[0].msg.Body, &env)
	if env.Traceparent != "00-trace-01" {
		t.Errorf("traceparent = %q", env.Traceparent)
	}
}

func TestTriggerEventKeyIsNullInTestMode(t *testing.T) {
	p := &fakePublisher{}
	test := run
	test.Mode = "test"
	if err := New(p, test, "test:x", 1, "").RunStarted(context.Background(), []engine.Step{{NodeID: "trigger", Type: "t"}}); err != nil {
		t.Fatal(err)
	}
	data := last(t, p, "run.started", append(slices.Clone(runKeys), "triggerEventKey", "startedAt", "steps")...)
	if v, ok := data["triggerEventKey"]; !ok || v != nil {
		t.Errorf("triggerEventKey = %v, want null", v)
	}
}

func TestStepStarted(t *testing.T) {
	p := &fakePublisher{}
	start := time.Date(2026, 12, 8, 10, 0, 1, 500_000_000, time.FixedZone("CET", 3600))
	err := New(p, run, "k", 3, "").StepStarted(context.Background(),
		engine.Step{NodeID: "node_2", Type: "discord.send_message", Position: 2, StartedAt: start})
	if err != nil {
		t.Fatal(err)
	}
	data := last(t, p, "run.step.started", "runId", "nodeId", "nodeType", "position", "attempt", "startedAt")
	if data["nodeId"] != "node_2" || data["position"] != float64(2) || data["attempt"] != float64(3) ||
		data["startedAt"] != "2026-12-08T09:00:01.500Z" {
		t.Errorf("data = %v", data)
	}
}

var stepCompletedKeys = []string{"runId", "nodeId", "nodeType", "position", "attempt", "status", "itemsIn", "itemsOut",
	"truncated", "error", "startedAt", "finishedAt"}

func TestStepCompletedSucceeded(t *testing.T) {
	p := &fakePublisher{}
	s := engine.Step{NodeID: "node_2", Type: "discord.send_message", Position: 2, Status: engine.StatusSucceeded,
		ItemsIn:   []map[string]any{{"content": "hi"}},
		ItemsOut:  []map[string]any{{"messageId": "99"}},
		StartedAt: time.Now(), FinishedAt: time.Now()}
	if err := New(p, run, "k", 1, "").StepCompleted(context.Background(), s); err != nil {
		t.Fatal(err)
	}
	data := last(t, p, "run.step.completed", stepCompletedKeys...)
	if data["status"] != "succeeded" || data["error"] != nil || data["truncated"] != false || data["attempt"] != float64(1) {
		t.Errorf("data = %v", data)
	}
	in, _ := data["itemsIn"].([]any)
	out, _ := data["itemsOut"].([]any)
	if len(in) != 1 || in[0].(map[string]any)["content"] != "hi" || len(out) != 1 || out[0].(map[string]any)["messageId"] != "99" {
		t.Errorf("items = %v / %v", in, out)
	}
}

func TestStepCompletedFailed(t *testing.T) {
	p := &fakePublisher{}
	s := engine.Step{NodeID: "node_1", Type: "t.fail", Position: 1, Status: engine.StatusFailed,
		Error:     sharednode.NewError("MISSING_VALUE", `input "content" is required`, false),
		StartedAt: time.Now(), FinishedAt: time.Now()}
	if err := New(p, run, "k", 1, "").StepCompleted(context.Background(), s); err != nil {
		t.Fatal(err)
	}
	data := last(t, p, "run.step.completed", stepCompletedKeys...)
	errObj, _ := data["error"].(map[string]any)
	if data["status"] != "failed" || errObj["code"] != "MISSING_VALUE" || errObj["retryable"] != false || len(errObj) != 3 {
		t.Errorf("data = %v", data)
	}
	// Never null: the schema wants arrays.
	if in, ok := data["itemsIn"].([]any); !ok || len(in) != 0 {
		t.Errorf("itemsIn = %#v", data["itemsIn"])
	}
	if out, ok := data["itemsOut"].([]any); !ok || len(out) != 0 {
		t.Errorf("itemsOut = %#v", data["itemsOut"])
	}
}

func TestStepCompletedIsTruncated(t *testing.T) {
	p := &fakePublisher{}
	big := strings.Repeat("x", 20<<10)
	items := []map[string]any{{"v": big}, {"v": big}, {"v": big}, {"v": big}}
	s := engine.Step{NodeID: "n", Type: "t", Status: engine.StatusSucceeded, ItemsIn: items[:1], ItemsOut: items}
	if err := New(p, run, "k", 1, "").StepCompleted(context.Background(), s); err != nil {
		t.Fatal(err)
	}
	data := last(t, p, "run.step.completed", stepCompletedKeys...)
	out, _ := data["itemsOut"].([]any)
	in, _ := data["itemsIn"].([]any)
	if data["truncated"] != true || len(out) != 3 || len(in) != 1 {
		t.Errorf("truncated = %v, %d items out, %d in", data["truncated"], len(out), len(in))
	}
}

func TestTruncate(t *testing.T) {
	item := func(n int) map[string]any { return map[string]any{"v": strings.Repeat("x", n)} }
	// {"v":"…"} is 8 bytes plus the string.
	exact := []map[string]any{item(MaxItemsBytes/2 - 10), item(MaxItemsBytes/2 - 9)}
	got, cut := Truncate(exact)
	if b, _ := json.Marshal(got); len(b) != MaxItemsBytes || cut || len(got) != 2 {
		t.Errorf("exactly %d bytes: %d bytes, %d items, cut %v", MaxItemsBytes, len(b), len(got), cut)
	}
	got, cut = Truncate(append(exact, item(0)))
	if b, _ := json.Marshal(got); len(b) > MaxItemsBytes || !cut || len(got) != 2 {
		t.Errorf("one more item: %d bytes, %d items, cut %v", len(b), len(got), cut)
	}
	got, cut = Truncate([]map[string]any{item(MaxItemsBytes)})
	if !cut || got == nil || len(got) != 0 {
		t.Errorf("one item too big: %v, cut %v", got, cut)
	}
	if got, cut := Truncate(nil); got == nil || cut {
		t.Errorf("nil: %v, cut %v", got, cut)
	}
}

var runFinishedKeys = append(slices.Clone(runKeys), "status", "error", "finishedAt")

func TestRunFinished(t *testing.T) {
	cases := map[string]struct {
		status engine.Status
		err    *engine.RunError
		want   map[string]any
	}{
		"succeeded":   {engine.StatusSucceeded, nil, nil},
		"node error":  {engine.StatusFailed, &engine.RunError{NodeID: "node_2", Code: "MISSING_VALUE", Message: "m"}, map[string]any{"nodeId": "node_2", "code": "MISSING_VALUE", "message": "m"}},
		"run timeout": {engine.StatusFailed, &engine.RunError{Code: "TIMEOUT", Message: "run exceeded 5m0s"}, map[string]any{"nodeId": nil, "code": "TIMEOUT", "message": "run exceeded 5m0s"}},
		"no error":    {engine.StatusFailed, nil, map[string]any{"nodeId": nil, "code": CodeRunFailed, "message": "the run failed"}},
		"stray error": {engine.StatusSucceeded, &engine.RunError{Code: "X"}, nil},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			p := &fakePublisher{}
			if err := New(p, run, "k", 1, "").Finished(context.Background(), c.status, c.err); err != nil {
				t.Fatal(err)
			}
			data := last(t, p, "run.finished", runFinishedKeys...)
			if data["status"] != string(c.status) || data["userId"] != run.UserID {
				t.Errorf("data = %v", data)
			}
			got, _ := data["error"].(map[string]any)
			if c.want == nil && data["error"] != nil || c.want != nil && !maps.Equal(got, c.want) {
				t.Errorf("error = %v, want %v", data["error"], c.want)
			}
		})
	}
}

func TestPublishError(t *testing.T) {
	boom := errors.New("nacked")
	e := New(&fakePublisher{err: boom}, run, "k", 1, "")
	if err := e.Finished(context.Background(), engine.StatusSucceeded, nil); !errors.Is(err, boom) {
		t.Errorf("err = %v", err)
	}
}
