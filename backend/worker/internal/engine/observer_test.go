package engine

import (
	"context"
	"errors"
	"slices"
	"testing"
	"time"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// recordingObserver records its calls, in order: "run", then
// "start:<node>" and "done:<node>:<status>".
type recordingObserver struct {
	events []string
	plan   []Step
	done   map[string]Step
	ctxs   []context.Context
	// failOn makes the call with that event fail.
	failOn string
}

func (o *recordingObserver) record(ctx context.Context, ev string) error {
	o.events = append(o.events, ev)
	o.ctxs = append(o.ctxs, ctx)
	if ev == o.failOn {
		return errors.New("broker down")
	}
	return nil
}

func (o *recordingObserver) RunStarted(ctx context.Context, steps []Step) error {
	o.plan = steps
	return o.record(ctx, "run")
}

func (o *recordingObserver) StepStarted(ctx context.Context, s Step) error {
	if s.StartedAt.IsZero() {
		o.events = append(o.events, "no startedAt")
	}
	return o.record(ctx, "start:"+s.NodeID)
}

func (o *recordingObserver) StepCompleted(ctx context.Context, s Step) error {
	if o.done == nil {
		o.done = map[string]Step{}
	}
	o.done[s.NodeID] = s
	return o.record(ctx, "done:"+s.NodeID+":"+string(s.Status))
}

func observe(t *testing.T, e *Engine, def Definition, data map[string]any) (*recordingObserver, Result, error) {
	t.Helper()
	o := &recordingObserver{}
	res, err := e.Execute(context.Background(), def, Run{ID: "r1", UserID: "u1", TriggerData: data, Observer: o})
	return o, res, err
}

func TestObserverSeesEveryStep(t *testing.T) {
	e, _ := newEngine(t)
	o, res, err := observe(t, e, chain(node("a", "t.upper", "{{ trigger.title }}"), node("b", "t.upper", "{{ a.text }}")),
		map[string]any{"title": "hi"})
	if err != nil || res.Status != StatusSucceeded {
		t.Fatalf("res = %+v, err = %v", res, err)
	}
	want := []string{"run", "start:trigger", "done:trigger:succeeded", "start:a", "done:a:succeeded", "start:b", "done:b:succeeded"}
	if !slices.Equal(o.events, want) {
		t.Errorf("events = %v, want %v", o.events, want)
	}
	for i, s := range o.plan {
		if s.Position != i || s.NodeID != []string{"trigger", "a", "b"}[i] || s.Status != StatusPending {
			t.Errorf("plan[%d] = %+v", i, s)
		}
	}
	if o.plan[0].Type != "t.event" || o.plan[1].Type != "t.upper" {
		t.Errorf("plan types = %s, %s", o.plan[0].Type, o.plan[1].Type)
	}
	trigger := o.done["trigger"]
	if trigger.ItemsOut[0]["title"] != "hi" || trigger.FinishedAt.IsZero() {
		t.Errorf("trigger = %+v", trigger)
	}
	if b := o.done["b"]; texts(b.ItemsIn)[0] != "HI" || texts(b.ItemsOut)[0] != "HI" || b.FinishedAt.Before(b.StartedAt) {
		t.Errorf("b = %+v", b)
	}
}

// A skipped step is never started nor completed: run-service marks it
// skipped on run.finished.
func TestObserverSkipsSkippedSteps(t *testing.T) {
	e, _ := newEngine(t)
	def := chain(condition("{{ trigger.label }}", "critical"), node("notify", "t.upper", "x"))
	def.Edges[1].Branch = "true"
	o, _, err := observe(t, e, def, map[string]any{"label": "minor"})
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"run", "start:trigger", "done:trigger:succeeded", "start:cond", "done:cond:succeeded"}
	if !slices.Equal(o.events, want) {
		t.Errorf("events = %v, want %v", o.events, want)
	}
}

func TestObserverSeesTheFailure(t *testing.T) {
	e, _ := newEngine(t)
	o, res, err := observe(t, e, chain(node("bad", "t.fail", "x"), node("after", "t.upper", "x")), map[string]any{})
	if err != nil || res.Status != StatusFailed {
		t.Fatalf("res = %+v, err = %v", res, err)
	}
	if want := []string{"run", "start:trigger", "done:trigger:succeeded", "start:bad", "done:bad:failed"}; !slices.Equal(o.events, want) {
		t.Errorf("events = %v, want %v", o.events, want)
	}
	if bad := o.done["bad"]; bad.Error == nil || bad.Error.Code != "BOOM" {
		t.Errorf("bad = %+v", bad)
	}
}

// A retryable failure is reported as a failed step of this attempt, then
// returned as a RunError that still unwraps to the NodeError.
func TestObserverSeesTheRetryableFailure(t *testing.T) {
	e, _ := newEngine(t)
	o, res, err := observe(t, e, chain(node("a", "t.flaky", "x"), node("b", "t.upper", "x")), map[string]any{})

	var re *RunError
	var ne *sharednode.NodeError
	if !errors.As(err, &re) || re.NodeID != "a" || re.Code != CodeNodeFailed || !errors.As(err, &ne) || !ne.Retryable {
		t.Fatalf("err = %#v", err)
	}
	if res.Status != "" {
		t.Errorf("status = %q, want empty: the run is not over", res.Status)
	}
	if want := []string{"run", "start:trigger", "done:trigger:succeeded", "start:a", "done:a:failed"}; !slices.Equal(o.events, want) {
		t.Errorf("events = %v, want %v", o.events, want)
	}
}

// The step that hits the run timeout is still reported: the observer gets
// the context of the job, not the one of the run.
func TestObserverAfterTheRunTimeout(t *testing.T) {
	e, _ := newEngine(t)
	e.RunTimeout = 20 * time.Millisecond
	o, res, err := observe(t, e, chain(node("slow", "t.wait", "x")), map[string]any{})
	if err != nil || res.Status != StatusFailed {
		t.Fatalf("res = %+v, err = %v", res, err)
	}
	if slow, ok := o.done["slow"]; !ok || slow.Error == nil || slow.Error.Code != CodeTimeout {
		t.Fatalf("slow = %+v", slow)
	}
	for i, ctx := range o.ctxs {
		if ctx.Err() != nil {
			t.Errorf("event %s got a done context", o.events[i])
		}
	}
}

func TestObserverErrorStopsTheRun(t *testing.T) {
	for _, failOn := range []string{"run", "start:trigger", "done:trigger:succeeded", "start:a", "done:a:succeeded"} {
		t.Run(failOn, func(t *testing.T) {
			e, rec := newEngine(t)
			o := &recordingObserver{failOn: failOn}
			res, err := e.Execute(context.Background(), chain(node("a", "t.upper", "x"), node("b", "t.upper", "x")),
				Run{TriggerData: map[string]any{}, Observer: o})
			if err == nil || res.Status != "" {
				t.Fatalf("res = %+v, err = %v: want a run to retry", res, err)
			}
			if o.events[len(o.events)-1] != failOn {
				t.Errorf("events = %v: went on after the failure", o.events)
			}
			for _, c := range rec.calls {
				if c.node == "b" {
					t.Error("b ran after the observer failed")
				}
			}
		})
	}
}

func TestActed(t *testing.T) {
	e, _ := newEngine(t)
	def := chain(condition("{{ trigger.label }}", "critical"), node("notify", "t.upper", "x"))
	def.Edges[1].Branch = "true"
	if res := execute(t, e, def, map[string]any{"label": "minor"}); res.Acted() {
		t.Error("a condition alone acted")
	}
	if res := execute(t, e, def, map[string]any{"label": "critical"}); !res.Acted() {
		t.Error("the reaction succeeded but Acted is false")
	}
	_, res, _ := observe(t, e, chain(node("a", "t.flaky", "x")), map[string]any{})
	if res.Acted() {
		t.Error("a failed reaction acted")
	}
	_, res, _ = observe(t, e, chain(node("a", "t.upper", "x"), node("b", "t.flaky", "x")), map[string]any{})
	if !res.Acted() {
		t.Error("a then failed b: a acted")
	}
}

type perItem struct{}

func (perItem) Meta() sharednode.Meta {
	return sharednode.Meta{Type: "t.each", Service: "t", Kind: sharednode.KindReaction, Version: 1,
		Cardinality: sharednode.CardinalityMany}
}

func (perItem) Run(_ context.Context, items []textIn) ([]textOut, error) {
	if items[0].Text == "boom" {
		return nil, sharednode.NewError("RATE_LIMITED", "429", true)
	}
	return []textOut{{items[0].Text}}, nil
}

func (n perItem) DryRun(ctx context.Context, items []textIn) ([]textOut, error) {
	return n.Run(ctx, items)
}

// A per-item reaction that acted on its first item before a retryable failure
// on the second one acted: a retry would send the first item again.
func TestActedOnAnEarlierItem(t *testing.T) {
	e, _ := newEngine(t)
	sharednode.Register(e.Registry, func(sharednode.NodeContext) sharednode.Node[textIn, textOut] { return perItem{} })
	if err := e.Registry.Err(); err != nil {
		t.Fatal(err)
	}
	def := chain(node("words", "t.split", "{{ trigger.text }}"), node("send", "t.each", "{{ words.text }}"))

	_, res, err := observe(t, e, def, map[string]any{"text": "ok boom"})
	if err == nil || res.Steps[2].Status != StatusFailed || !res.Steps[2].acted {
		t.Errorf("ok then boom: err = %v, status = %s, acted = %v", err, res.Steps[2].Status, res.Steps[2].acted)
	}
	_, res, err = observe(t, e, def, map[string]any{"text": "boom ok"})
	if err == nil || res.Steps[2].acted {
		t.Errorf("boom first: err = %v, acted = %v", err, res.Steps[2].acted)
	}
	// Alone after the trigger, only the partial send counts.
	alone := chain(node("send", "t.each", "{{ trigger.text }}"))
	if _, res, _ = observe(t, e, alone, map[string]any{"text": "boom"}); res.Acted() {
		t.Error("a reaction that failed on its only item acted")
	}
}

// An invalid version fails before the observer hears of the run: run.finished
// alone reports it.
func TestObserverNotCalledForAnInvalidVersion(t *testing.T) {
	e, _ := newEngine(t)
	o, res, err := observe(t, e, chain(node("a", "t.gone", "x")), map[string]any{})
	if err != nil || res.Status != StatusFailed || len(o.events) != 0 {
		t.Fatalf("res = %+v, err = %v, events = %v", res, err, o.events)
	}
}

type secretIn struct {
	Text  string `json:"text" area:"required,templatable,label=t.text"`
	Token string `json:"token" area:"required,templatable,secret,label=t.token"`
}

type secretNode struct{}

func (secretNode) Meta() sharednode.Meta {
	return sharednode.Meta{Type: "t.secret", Service: "t", Kind: sharednode.KindReaction, Version: 1,
		Cardinality: sharednode.CardinalityOne}
}

func (secretNode) Run(_ context.Context, items []secretIn) ([]textOut, error) {
	out := make([]textOut, len(items))
	for i, it := range items {
		out[i].Text = it.Text
	}
	return out, nil
}

func (n secretNode) DryRun(ctx context.Context, items []secretIn) ([]textOut, error) {
	return n.Run(ctx, items)
}

func TestMaskedItemsIn(t *testing.T) {
	e, _ := newEngine(t)
	sharednode.Register(e.Registry, func(sharednode.NodeContext) sharednode.Node[secretIn, textOut] { return secretNode{} })
	if err := e.Registry.Err(); err != nil {
		t.Fatal(err)
	}
	config := map[string]any{"text": "{{ trigger.t }}"}
	config["token"] = "{{ trigger.k }}"
	n := NodeDef{ID: "s", Type: "t.secret", Config: config}
	o, _, err := observe(t, e, chain(n), map[string]any{"t": "hello", "k": "sk-live"})
	if err != nil {
		t.Fatal(err)
	}
	s := o.done["s"]
	masked := s.MaskedItemsIn()
	if len(masked) != 1 || masked[0]["token"] != Masked || masked[0]["text"] != "hello" {
		t.Errorf("masked = %v", masked)
	}
	if s.ItemsIn[0]["token"] != "sk-live" {
		t.Errorf("MaskedItemsIn changed the step itself: %v", s.ItemsIn)
	}
}

// Items never resolved (an earlier item failed) are left out, never null.
func TestMaskedItemsInSkipsUnresolvedItems(t *testing.T) {
	s := Step{ItemsIn: []map[string]any{{"text": "a"}, nil}}
	if got := s.MaskedItemsIn(); len(got) != 1 || got[0]["text"] != "a" {
		t.Errorf("masked = %v", got)
	}
}
