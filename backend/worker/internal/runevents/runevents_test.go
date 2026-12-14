package runevents

import (
	"context"
	"encoding/json"
	"errors"
	"slices"
	"strings"
	"testing"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

type published struct {
	exchange, key string
	mandatory     bool
	env           message.Envelope
	data          map[string]any
}

type fakePublisher struct {
	err  error
	sent []published
}

func (p *fakePublisher) Publish(_ context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error {
	if p.err != nil {
		return p.err
	}
	env, err := message.Decode(msg.Body, key)
	if err != nil {
		return err
	}
	var data map[string]any
	if err := json.Unmarshal(env.Data, &data); err != nil {
		return err
	}
	p.sent = append(p.sent, published{exchange, key, mandatory, env, data})
	return nil
}

var live = Run{
	RunID:           "0193a6f0-7c1e-7a11-9d0e-000000000002",
	WorkflowID:      "3f1b8c2e-1d4a-4b6f-9a2c-5e7d8f9a0b1c",
	Version:         3,
	UserID:          "8a2d4e6f-0b1c-4d3e-8f5a-6b7c8d9e0f1a",
	Mode:            "live",
	TriggerEventKey: "123456:opened",
}

var at = time.Date(2026, 12, 8, 10, 0, 1, 118_000_000, time.UTC)

// keys checks data has exactly the properties of the contract, all required.
func keys(t *testing.T, data map[string]any, want ...string) {
	t.Helper()
	var got []string
	for k := range data {
		got = append(got, k)
	}
	slices.Sort(got)
	slices.Sort(want)
	if !slices.Equal(got, want) {
		t.Errorf("keys = %v, want %v", got, want)
	}
}

func last(t *testing.T, p *fakePublisher, typ string) map[string]any {
	t.Helper()
	if len(p.sent) == 0 {
		t.Fatal("nothing published")
	}
	m := p.sent[len(p.sent)-1]
	if m.exchange != "area.events" || m.key != typ || !m.mandatory || m.env.Type != typ || m.env.Attempt != 1 {
		t.Fatalf("published %s to %s/%s (mandatory %v), attempt %d", m.env.Type, m.exchange, m.key, m.mandatory, m.env.Attempt)
	}
	return m.data
}

var runKeys = []string{"runId", "workflowId", "workflowVersion", "userId", "mode"}

func TestRunStarted(t *testing.T) {
	for mode, key := range map[string]any{"live": "123456:opened", "test": nil} {
		t.Run(mode, func(t *testing.T) {
			p := &fakePublisher{}
			run := live
			run.Mode = mode
			steps := []engine.Step{
				{NodeID: "trigger", Type: "github.issue_opened", Position: 0, StartedAt: at},
				{NodeID: "node_1", Type: "discord.send_message", Position: 1},
			}
			if err := New(p, run, 2).RunStarted(context.Background(), steps); err != nil {
				t.Fatal(err)
			}
			d := last(t, p, TypeStarted)
			keys(t, d, append(runKeys, "triggerEventKey", "startedAt", "steps")...)
			if d["triggerEventKey"] != key || d["startedAt"] != "2026-12-08T10:00:01.118Z" || d["workflowVersion"] != 3.0 {
				t.Errorf("data = %v", d)
			}
			got, _ := json.Marshal(d["steps"])
			want := `[{"nodeId":"trigger","nodeType":"github.issue_opened","position":0},{"nodeId":"node_1","nodeType":"discord.send_message","position":1}]`
			if string(got) != want {
				t.Errorf("steps = %s", got)
			}
		})
	}
}

func TestStepStarted(t *testing.T) {
	p := &fakePublisher{}
	err := New(p, live, 2).StepStarted(context.Background(), engine.Step{NodeID: "node_1", Type: "t.x", Position: 1, StartedAt: at})
	if err != nil {
		t.Fatal(err)
	}
	d := last(t, p, TypeStepStarted)
	keys(t, d, "runId", "nodeId", "nodeType", "position", "attempt", "startedAt")
	if d["attempt"] != 2.0 || d["nodeId"] != "node_1" || d["position"] != 1.0 {
		t.Errorf("data = %v", d)
	}
}

func TestStepCompletedMasksSecrets(t *testing.T) {
	p := &fakePublisher{}
	in := []map[string]any{{"content": "hi", "token": "s3cr3t"}, {"content": "no token"}}
	step := engine.Step{
		NodeID: "node_1", Type: "discord.send_message", Position: 1, Status: engine.StatusFailed,
		Secrets: []string{"token"}, ItemsIn: in, StartedAt: at, FinishedAt: at,
		Error: sharednode.NewError("AUTH_REVOKED", "token revoked", false),
	}
	if err := New(p, live, 1).StepCompleted(context.Background(), step); err != nil {
		t.Fatal(err)
	}
	d := last(t, p, TypeStepCompleted)
	keys(t, d, "runId", "nodeId", "nodeType", "position", "attempt", "status", "itemsIn", "itemsOut",
		"truncated", "error", "startedAt", "finishedAt")

	got, _ := json.Marshal(d["itemsIn"])
	if string(got) != `[{"content":"hi","token":"***"},{"content":"no token"}]` {
		t.Errorf("itemsIn = %s", got)
	}
	if in[0]["token"] != "s3cr3t" {
		t.Error("the items of the engine were changed")
	}
	if out, ok := d["itemsOut"].([]any); !ok || len(out) != 0 {
		t.Errorf("itemsOut = %#v, want []", d["itemsOut"])
	}
	errObj, _ := json.Marshal(d["error"])
	if string(errObj) != `{"code":"AUTH_REVOKED","message":"token revoked","retryable":false}` || d["status"] != "failed" {
		t.Errorf("status %v, error %s", d["status"], errObj)
	}
}

func TestStepCompletedSucceeded(t *testing.T) {
	p := &fakePublisher{}
	step := engine.Step{NodeID: "trigger", Type: "t.event", Status: engine.StatusSucceeded,
		ItemsOut: []map[string]any{{"title": "x"}}, StartedAt: at, FinishedAt: at}
	if err := New(p, live, 1).StepCompleted(context.Background(), step); err != nil {
		t.Fatal(err)
	}
	d := last(t, p, TypeStepCompleted)
	if d["error"] != nil || d["truncated"] != false || d["status"] != "succeeded" {
		t.Errorf("data = %v", d)
	}
}

func TestTruncate(t *testing.T) {
	item := func(n int) map[string]any { return map[string]any{"v": strings.Repeat("a", n)} }
	// {"v":"…"} is 8 bytes plus the value; [ ] and one comma make 3 more.
	half := (MaxItemsSize-3)/2 - 8

	fit := []map[string]any{item(half), item(MaxItemsSize - 3 - 16 - half)}
	if b, _ := json.Marshal(fit); len(b) != MaxItemsSize {
		t.Fatalf("fixture is %d bytes", len(b))
	}
	if got, cut := truncate(fit); cut || len(got) != 2 {
		t.Errorf("exactly %d bytes: kept %d, truncated %v", MaxItemsSize, len(got), cut)
	}

	over := []map[string]any{item(half), item(MaxItemsSize - 3 - 16 - half + 1), item(1)}
	if got, cut := truncate(over); !cut || len(got) != 1 {
		t.Errorf("one byte over: kept %d, truncated %v", len(got), cut)
	}
	if got, cut := truncate([]map[string]any{item(MaxItemsSize)}); !cut || got == nil || len(got) != 0 {
		t.Errorf("one huge item: kept %v, truncated %v", got, cut)
	}
	if got, cut := truncate(nil); cut || got == nil {
		t.Errorf("nil: %v, %v", got, cut)
	}
}

func TestFinished(t *testing.T) {
	cases := map[string]struct {
		status engine.Status
		err    *engine.RunError
		want   string
	}{
		"succeeded": {engine.StatusSucceeded, nil, `null`},
		"node":      {engine.StatusFailed, &engine.RunError{NodeID: "node_2", Code: "MISSING_VALUE", Message: "m"}, `{"code":"MISSING_VALUE","message":"m","nodeId":"node_2"}`},
		"run level": {engine.StatusFailed, &engine.RunError{Code: "TIMEOUT", Message: "m"}, `{"code":"TIMEOUT","message":"m","nodeId":null}`},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			p := &fakePublisher{}
			if err := New(p, live, 1).Finished(context.Background(), c.status, c.err); err != nil {
				t.Fatal(err)
			}
			d := last(t, p, TypeFinished)
			keys(t, d, append(runKeys, "status", "error", "finishedAt")...)
			got, _ := json.Marshal(d["error"])
			if string(got) != c.want || d["status"] != string(c.status) {
				t.Errorf("status %v, error %s, want %s", d["status"], got, c.want)
			}
		})
	}
}

func TestPublishError(t *testing.T) {
	down := errors.New("down")
	err := New(&fakePublisher{err: down}, live, 1).Finished(context.Background(), engine.StatusSucceeded, nil)
	if !errors.Is(err, down) {
		t.Errorf("err = %v", err)
	}
}
