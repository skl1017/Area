package engine

import (
	"context"
	"errors"
	"io"
	"log/slog"
	"slices"
	"strings"
	"sync"
	"testing"
	"time"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/shared-node/core"
)

type textIn struct {
	Text  string `json:"text" area:"required,templatable,label=t.text"`
	Token string `json:"token" area:"templatable,secret,label=t.token"`
}

type textOut struct {
	Text string `json:"text" area:"label=t.text"`
}

type runFn func(ctx context.Context, nc sharednode.NodeContext, items []textIn) ([]textOut, error)

type fn struct {
	meta sharednode.Meta
	run  runFn
	nc   sharednode.NodeContext
}

func (f fn) Meta() sharednode.Meta { return f.meta }

func (f fn) Run(ctx context.Context, items []textIn) ([]textOut, error) {
	return f.run(ctx, f.nc, items)
}

func (fn) DryRun(_ context.Context, items []textIn) ([]textOut, error) {
	out := make([]textOut, len(items))
	for i := range out {
		out[i].Text = "dry"
	}
	return out, nil
}

type call struct {
	node      string
	texts     []string
	itemIndex int
}

type recorder struct {
	mu    sync.Mutex
	calls []call
}

func (r *recorder) add(nc sharednode.NodeContext, items []textIn) {
	r.mu.Lock()
	defer r.mu.Unlock()
	c := call{node: nc.NodeID, itemIndex: nc.ItemIndex}
	for _, it := range items {
		c.texts = append(c.texts, it.Text)
	}
	r.calls = append(r.calls, c)
}

func each(f func(string) string) func([]textIn) []textOut {
	return func(items []textIn) []textOut {
		out := make([]textOut, len(items))
		for i, it := range items {
			out[i].Text = f(it.Text)
		}
		return out
	}
}

func newEngine(t *testing.T) (*Engine, *recorder) {
	t.Helper()
	rec := &recorder{}
	r := sharednode.NewRegistry()
	r.AddService(core.Service)
	sharednode.Register(r, core.NewCondition)
	r.AddService(sharednode.Service{ID: "t", Auth: sharednode.AuthNone})
	r.AddService(sharednode.Service{ID: "o", Auth: sharednode.AuthOAuth2})

	add := func(typ string, many bool, run runFn) {
		meta := sharednode.Meta{Type: typ, Service: typ[:strings.Index(typ, ".")], Kind: sharednode.KindReaction,
			Version: 1, Cardinality: sharednode.CardinalityOne}
		if many {
			meta.Cardinality = sharednode.CardinalityMany
		}
		if meta.Service == "o" {
			meta.Requires = &sharednode.Requires{Connection: "o"}
		}
		sharednode.Register(r, func(nc sharednode.NodeContext) sharednode.Node[textIn, textOut] {
			return fn{meta: meta, nc: nc, run: func(ctx context.Context, nc sharednode.NodeContext, items []textIn) ([]textOut, error) {
				rec.add(nc, items)
				return run(ctx, nc, items)
			}}
		})
	}
	pure := func(f func([]textIn) []textOut) runFn {
		return func(_ context.Context, _ sharednode.NodeContext, items []textIn) ([]textOut, error) {
			return f(items), nil
		}
	}
	add("t.upper", false, pure(each(strings.ToUpper)))
	add("t.split", true, pure(func(items []textIn) []textOut {
		var out []textOut
		for _, w := range strings.Fields(items[0].Text) {
			out = append(out, textOut{w})
		}
		return out
	}))
	add("t.fail", false, func(context.Context, sharednode.NodeContext, []textIn) ([]textOut, error) {
		return nil, sharednode.NewError("BOOM", "boom", false)
	})
	add("t.flaky", false, func(context.Context, sharednode.NodeContext, []textIn) ([]textOut, error) {
		return nil, errors.New("connection reset")
	})
	add("t.wait", false, func(ctx context.Context, _ sharednode.NodeContext, _ []textIn) ([]textOut, error) {
		<-ctx.Done()
		return nil, ctx.Err()
	})
	add("t.stuck", false, func(context.Context, sharednode.NodeContext, []textIn) ([]textOut, error) {
		time.Sleep(time.Second)
		return nil, nil
	})
	add("t.panic", false, func(context.Context, sharednode.NodeContext, []textIn) ([]textOut, error) {
		panic("nil map")
	})
	add("o.whoami", false, func(ctx context.Context, nc sharednode.NodeContext, _ []textIn) ([]textOut, error) {
		token, err := nc.Credentials.AccessToken(ctx)
		return []textOut{{token}}, err
	})
	if err := r.Err(); err != nil {
		t.Fatal(err)
	}

	return &Engine{
		Registry: r,
		Credentials: func(connectionID, userID string) sharednode.Credentials {
			return token(connectionID + "@" + userID)
		},
		Log:         slog.New(slog.NewTextHandler(io.Discard, nil)),
		NodeTimeout: time.Second,
		RunTimeout:  5 * time.Second,
	}, rec
}

type token string

func (t token) AccessToken(context.Context) (string, error) { return string(t), nil }

func node(id, typ, text string) NodeDef {
	return NodeDef{ID: id, Type: typ, Config: map[string]any{"text": text}}
}

func condition(left, right string) NodeDef {
	return NodeDef{ID: "cond", Type: "core.condition", Config: map[string]any{"left": left, "operator": "eq", "right": right}}
}

func chain(nodes ...NodeDef) Definition {
	def := Definition{Trigger: NodeDef{Type: "t.event"}, Nodes: nodes}
	from := TriggerID
	for _, n := range nodes {
		def.Edges = append(def.Edges, Edge{From: from, To: n.ID})
		from = n.ID
	}
	return def
}

func execute(t *testing.T, e *Engine, def Definition, data map[string]any) Result {
	t.Helper()
	res, err := e.Execute(context.Background(), def, Run{ID: "r1", UserID: "u1", TriggerData: data})
	if err != nil {
		t.Fatalf("Execute: %v", err)
	}
	return res
}

func statuses(res Result) []Status {
	var s []Status
	for _, st := range res.Steps {
		s = append(s, st.Status)
	}
	return s
}

func texts(items []map[string]any) []string {
	var out []string
	for _, it := range items {
		out = append(out, it["text"].(string))
	}
	return out
}

func TestChainResolvesTheLineage(t *testing.T) {
	e, _ := newEngine(t)
	res := execute(t, e, chain(
		node("a", "t.upper", "{{ trigger.title }} world"),
		node("b", "t.upper", "{{ a.text }}!{{ trigger.title }}"),
	), map[string]any{"title": "hello"})

	if res.Status != StatusSucceeded || res.Error != nil {
		t.Fatalf("result = %+v", res)
	}
	if got := texts(res.Steps[2].ItemsIn); !slices.Equal(got, []string{"HELLO WORLD!hello"}) {
		t.Errorf("b in = %v", got)
	}
	if got := texts(res.Steps[2].ItemsOut); !slices.Equal(got, []string{"HELLO WORLD!HELLO"}) {
		t.Errorf("b out = %v", got)
	}
	for i, st := range res.Steps {
		if st.Position != i || st.NodeID != []string{"trigger", "a", "b"}[i] {
			t.Errorf("step %d = %s at %d", i, st.NodeID, st.Position)
		}
	}
	if res.Steps[0].Type != "t.event" || res.Steps[0].ItemsOut[0]["title"] != "hello" {
		t.Errorf("trigger step = %+v", res.Steps[0])
	}
}

func TestConditionRoutesEachItem(t *testing.T) {
	e, rec := newEngine(t)
	def := chain(node("split", "t.split", "{{ trigger.text }}"), condition("{{ split.text }}", "b"))
	def.Nodes = append(def.Nodes, node("yes", "t.upper", "{{ split.text }}={{ cond.result }}"), node("no", "t.upper", "{{ split.text }}"))
	def.Edges = append(def.Edges, Edge{From: "cond", To: "no", Branch: "false"}, Edge{From: "cond", To: "yes", Branch: "true"})

	res := execute(t, e, def, map[string]any{"text": "a b c"})

	if res.Status != StatusSucceeded {
		t.Fatalf("result = %+v", res)
	}
	order := []string{}
	for _, st := range res.Steps {
		order = append(order, st.NodeID)
	}
	if !slices.Equal(order, []string{"trigger", "split", "cond", "yes", "no"}) {
		t.Errorf("order = %v: true branch first", order)
	}
	if got := texts(res.Steps[3].ItemsOut); !slices.Equal(got, []string{"B=TRUE"}) {
		t.Errorf("true branch = %v", got)
	}
	if got := texts(res.Steps[4].ItemsOut); !slices.Equal(got, []string{"A", "C"}) {
		t.Errorf("false branch = %v", got)
	}
	if c := rec.calls[0]; c.node != "split" || len(rec.calls) != 3 {
		t.Errorf("calls = %+v: one call per node with CardinalityOne", rec.calls)
	}
}

func TestManyCallsOneItemAtATime(t *testing.T) {
	e, rec := newEngine(t)
	res := execute(t, e, chain(
		node("words", "t.split", "{{ trigger.text }}"),
		node("letters", "t.split", "{{ words.text }}"),
	), map[string]any{"text": "a b"})

	if res.Status != StatusSucceeded {
		t.Fatalf("result = %+v", res)
	}
	var letters []call
	for _, c := range rec.calls {
		if c.node == "letters" {
			letters = append(letters, c)
		}
	}
	if len(letters) != 2 || letters[0].itemIndex != 0 || letters[1].itemIndex != 1 || letters[1].texts[0] != "b" {
		t.Errorf("letters calls = %+v", letters)
	}
}

func TestEmptyBranchEndsTheRun(t *testing.T) {
	e, rec := newEngine(t)
	def := chain(condition("{{ trigger.label }}", "critical"), node("notify", "t.upper", "x"))
	def.Edges[1].Branch = "true"

	res := execute(t, e, def, map[string]any{"label": "minor"})

	if res.Status != StatusSucceeded || !slices.Equal(statuses(res), []Status{StatusSucceeded, StatusSucceeded, StatusSkipped}) {
		t.Fatalf("result = %+v", res)
	}
	if len(rec.calls) != 0 {
		t.Errorf("calls = %+v", rec.calls)
	}
}

func TestEmptyOutputStopsTheBranch(t *testing.T) {
	e, _ := newEngine(t)
	res := execute(t, e, chain(node("split", "t.split", "{{ trigger.text }}"), node("next", "t.upper", "x")),
		map[string]any{"text": " "})

	if res.Status != StatusSucceeded || !slices.Equal(statuses(res), []Status{StatusSucceeded, StatusSucceeded, StatusSkipped}) {
		t.Fatalf("result = %+v", res)
	}
}

func TestNonRetryableErrorFailsTheRun(t *testing.T) {
	cases := map[string]struct {
		node    NodeDef
		code    string
		message string
	}{
		"node error":    {node("bad", "t.fail", "x"), "BOOM", "boom"},
		"missing value": {node("bad", "t.upper", "{{ trigger.absent }}"), sharednode.CodeMissingValue, "input text"},
		"panic":         {node("bad", "t.panic", "x"), CodeNodePanic, "nil map"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			e, rec := newEngine(t)
			res := execute(t, e, chain(c.node, node("after", "t.upper", "x")), map[string]any{})

			if res.Status != StatusFailed || res.Error == nil || res.Error.NodeID != "bad" || res.Error.Code != c.code ||
				!strings.Contains(res.Error.Message, c.message) {
				t.Fatalf("result = %+v, error = %+v", res, res.Error)
			}
			if !slices.Equal(statuses(res), []Status{StatusSucceeded, StatusFailed, StatusSkipped}) {
				t.Errorf("statuses = %v", statuses(res))
			}
			if res.Steps[1].Error == nil || res.Steps[1].Error.Retryable {
				t.Errorf("step error = %+v", res.Steps[1].Error)
			}
			for _, call := range rec.calls {
				if call.node == "after" {
					t.Error("a node after the failure ran")
				}
			}
		})
	}
}

func TestUnresolvedItemIsNotPublished(t *testing.T) {
	e, _ := newEngine(t)
	res := execute(t, e, chain(node("a", "t.split", "x y"), node("b", "t.upper", "{{ a.text }}{{ trigger.absent }}")), map[string]any{})
	if res.Status != StatusFailed || len(res.Steps[2].ItemsIn) != 0 {
		t.Errorf("status = %q, itemsIn = %v", res.Status, res.Steps[2].ItemsIn)
	}
}

func TestRetryableErrorIsReturned(t *testing.T) {
	e, _ := newEngine(t)
	res, err := e.Execute(context.Background(), chain(node("a", "t.flaky", "x"), node("b", "t.upper", "x")), Run{TriggerData: map[string]any{}})

	if !sharednode.IsRetryable(err) || res.Status != "" {
		t.Fatalf("err = %v, status = %q", err, res.Status)
	}
	if !slices.Equal(statuses(res), []Status{StatusSucceeded, StatusFailed, StatusPending}) {
		t.Errorf("statuses = %v", statuses(res))
	}
}

func TestNodeTimeout(t *testing.T) {
	for _, typ := range []string{"t.wait", "t.stuck"} {
		t.Run(typ, func(t *testing.T) {
			e, _ := newEngine(t)
			e.NodeTimeout = 20 * time.Millisecond
			start := time.Now()
			_, err := e.Execute(context.Background(), chain(node("slow", typ, "x")), Run{TriggerData: map[string]any{}})

			var ne *sharednode.NodeError
			if !errors.As(err, &ne) || ne.Code != CodeTimeout || !ne.Retryable {
				t.Fatalf("err = %v, want a retryable TIMEOUT", err)
			}
			if elapsed := time.Since(start); elapsed > 500*time.Millisecond {
				t.Errorf("returned after %s", elapsed)
			}
		})
	}
}

func TestRunTimeout(t *testing.T) {
	e, _ := newEngine(t)
	e.RunTimeout = 20 * time.Millisecond
	res := execute(t, e, chain(node("slow", "t.wait", "x"), node("after", "t.upper", "x")), map[string]any{})

	if res.Status != StatusFailed || res.Error == nil || res.Error.Code != CodeTimeout || res.Error.NodeID != "" {
		t.Fatalf("result = %+v, error = %+v", res, res.Error)
	}
	if !slices.Equal(statuses(res), []Status{StatusSucceeded, StatusFailed, StatusSkipped}) {
		t.Errorf("statuses = %v", statuses(res))
	}
}

func TestCancelledJob(t *testing.T) {
	e, _ := newEngine(t)
	ctx, cancel := context.WithCancel(context.Background())
	time.AfterFunc(20*time.Millisecond, cancel)
	_, err := e.Execute(ctx, chain(node("slow", "t.wait", "x")), Run{TriggerData: map[string]any{}})

	if !errors.Is(err, context.Canceled) {
		t.Fatalf("err = %v, want context.Canceled", err)
	}
}

func TestDryRun(t *testing.T) {
	e, _ := newEngine(t)
	res, err := e.Execute(context.Background(), chain(node("a", "t.upper", "x"), node("b", "t.upper", "{{ a.text }}")),
		Run{DryRun: true, TriggerData: map[string]any{}})

	if err != nil || !slices.Equal(texts(res.Steps[2].ItemsIn), []string{"dry"}) || !slices.Equal(texts(res.Steps[2].ItemsOut), []string{"dry"}) {
		t.Fatalf("result = %+v, err = %v", res, err)
	}
}

func TestCredentialsOfTheConnection(t *testing.T) {
	e, _ := newEngine(t)
	n := node("me", "o.whoami", "x")
	n.ConnectionID = "c1"
	res := execute(t, e, chain(n), map[string]any{})

	if got := texts(res.Steps[1].ItemsOut); !slices.Equal(got, []string{"c1@u1"}) {
		t.Fatalf("out = %v", got)
	}
}

func TestInvalidVersionRunsNothing(t *testing.T) {
	twoParents := chain(node("a", "t.upper", "x"), node("b", "t.upper", "x"))
	twoParents.Edges = append(twoParents.Edges, Edge{From: TriggerID, To: "b"})
	unreachable := chain(node("a", "t.upper", "x"))
	unreachable.Nodes = append(unreachable.Nodes, node("b", "t.upper", "x"), node("c", "t.upper", "x"))
	unreachable.Edges = append(unreachable.Edges, Edge{From: "b", To: "c"}, Edge{From: "c", To: "b"})
	noBranch := chain(condition("x", "y"), node("a", "t.upper", "x"))

	cases := map[string]struct {
		def  Definition
		code string
	}{
		"unknown type": {chain(node("a", "t.upper", "x"), node("b", "t.gone", "x")), CodeUnknownNodeType},
		"two parents":  {twoParents, CodeInvalidWorkflow},
		"cycle":        {unreachable, CodeInvalidWorkflow},
		"no branch":    {noBranch, CodeInvalidWorkflow},
		"unknown edge": {func() Definition { d := chain(); d.Edges = []Edge{{From: TriggerID, To: "x"}}; return d }(), CodeInvalidWorkflow},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			e, rec := newEngine(t)
			res := execute(t, e, c.def, map[string]any{})
			if res.Status != StatusFailed || res.Error == nil || res.Error.Code != c.code {
				t.Fatalf("result = %+v, error = %+v", res, res.Error)
			}
			if len(rec.calls) != 0 {
				t.Errorf("calls = %+v", rec.calls)
			}
		})
	}
}

func TestTriggerAlone(t *testing.T) {
	e, _ := newEngine(t)
	res := execute(t, e, chain(), map[string]any{"a": 1})
	if res.Status != StatusSucceeded || len(res.Steps) != 1 {
		t.Fatalf("result = %+v", res)
	}
}

func TestStepsKnowTheirSecrets(t *testing.T) {
	e, _ := newEngine(t)
	res := execute(t, e, chain(node("a", "t.upper", "x")), map[string]any{})
	if res.Steps[0].Secrets != nil || !slices.Equal(res.Steps[1].Secrets, []string{"token"}) {
		t.Errorf("secrets = %v, %v", res.Steps[0].Secrets, res.Steps[1].Secrets)
	}
}

type observed struct {
	events []string
	steps  []Step
	failOn string
}

func (o *observed) record(event string) error {
	o.events = append(o.events, event)
	if event == o.failOn {
		return errors.New("broker down")
	}
	return nil
}

func (o *observed) RunStarted(_ context.Context, steps []Step) error {
	o.steps = steps
	return o.record("run.started")
}

func (o *observed) StepStarted(_ context.Context, s Step) error {
	return o.record("started " + s.NodeID)
}

func (o *observed) StepCompleted(_ context.Context, s Step) error {
	return o.record(string(s.Status) + " " + s.NodeID)
}

func TestObserverSeesEveryExecutedStep(t *testing.T) {
	e, _ := newEngine(t)
	obs := &observed{}
	def := chain(condition("{{ trigger.k }}", "yes"), node("a", "t.upper", "x"))
	def.Edges[1].Branch = "true"
	res, err := e.Execute(context.Background(), def, Run{TriggerData: map[string]any{"k": "no"}, Observer: obs})
	if err != nil || res.Status != StatusSucceeded {
		t.Fatalf("status = %q, err = %v", res.Status, err)
	}

	want := []string{"run.started", "succeeded trigger", "started cond", "succeeded cond"}
	if !slices.Equal(obs.events, want) {
		t.Errorf("events = %v, want %v", obs.events, want)
	}
	if len(obs.steps) != 3 || obs.steps[1].Status != StatusPending || obs.steps[2].NodeID != "a" {
		t.Errorf("planned steps = %+v", obs.steps)
	}
}

func TestObserverSeesTheFailedStep(t *testing.T) {
	e, _ := newEngine(t)
	obs := &observed{}
	_, err := e.Execute(context.Background(), chain(node("a", "t.flaky", "x"), node("b", "t.upper", "x")),
		Run{TriggerData: map[string]any{}, Observer: obs})
	if !sharednode.IsRetryable(err) {
		t.Fatalf("err = %v", err)
	}
	want := []string{"run.started", "succeeded trigger", "started a", "failed a"}
	if !slices.Equal(obs.events, want) {
		t.Errorf("events = %v, want %v", obs.events, want)
	}
}

func TestObserverErrorStopsTheRun(t *testing.T) {
	for _, failOn := range []string{"run.started", "started a", "succeeded a"} {
		t.Run(failOn, func(t *testing.T) {
			e, rec := newEngine(t)
			obs := &observed{failOn: failOn}
			res, err := e.Execute(context.Background(), chain(node("a", "t.upper", "x"), node("b", "t.upper", "x")),
				Run{TriggerData: map[string]any{}, Observer: obs})

			if err == nil || res.Status != "" {
				t.Fatalf("status = %q, err = %v: want the run not over", res.Status, err)
			}
			for _, c := range rec.calls {
				if c.node == "b" || (c.node == "a" && failOn != "succeeded a") {
					t.Errorf("node %s ran after the observer failed", c.node)
				}
			}
		})
	}
}
