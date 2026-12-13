package sharednode

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
)

type echoIn struct {
	Value any      `json:"value" area:"templatable,label=x.value"`
	Count int      `json:"count" area:"label=x.count"`
	Keys  []string `json:"keys" area:"outputs,label=x.keys"`
}

type echo struct {
	meta Meta
	out  func([]echoIn) []map[string]any
}

func (e echo) Meta() Meta { return e.meta }

func (e echo) Run(_ context.Context, items []echoIn) ([]map[string]any, error) {
	return e.out(items), nil
}

func (echo) DryRun(_ context.Context, items []echoIn) ([]map[string]any, error) {
	return []map[string]any{{"dry": len(items)}}, nil
}

func runnerFor(t *testing.T, cardinality Cardinality, out func([]echoIn) []map[string]any) Runner {
	t.Helper()
	r := NewRegistry()
	r.AddService(Service{ID: "x", Auth: AuthNone})
	m := Meta{Type: "x.echo", Service: "x", Kind: KindReaction, Version: 1, Cardinality: cardinality}
	Register(r, func(NodeContext) Node[echoIn, map[string]any] { return echo{meta: m, out: out} })
	if err := r.Err(); err != nil {
		t.Fatal(err)
	}
	x, ok := r.Lookup("x.echo")
	if !ok {
		t.Fatal("x.echo not found")
	}
	return x
}

func TestRunnerRoundTrip(t *testing.T) {
	var got []echoIn
	x := runnerFor(t, CardinalityOne, func(items []echoIn) []map[string]any {
		got = items
		return []map[string]any{{"id": json.Number("1311864720347271209")}}
	})
	out, err := x.Run(context.Background(), NodeContext{}, []map[string]any{
		{"value": json.Number("1311864720347271208"), "count": json.Number("3")},
	}, false)
	if err != nil {
		t.Fatal(err)
	}
	if got[0].Value != json.Number("1311864720347271208") || got[0].Count != 3 {
		t.Errorf("items in = %+v", got)
	}
	if out[0]["id"] != json.Number("1311864720347271209") {
		t.Errorf("items out = %v", out)
	}

	out, err = x.Run(context.Background(), NodeContext{}, []map[string]any{{}}, true)
	if err != nil || out[0]["dry"] != json.Number("1") {
		t.Errorf("dry run = %v, %v", out, err)
	}
}

func TestRunnerContract(t *testing.T) {
	cases := map[string]struct {
		cardinality Cardinality
		items       []map[string]any
		out         []map[string]any
		code        string
	}{
		"mistyped input": {CardinalityOne, []map[string]any{{"count": "three"}}, nil, CodeInvalidInput},
		"one per item":   {CardinalityOne, []map[string]any{{}, {}}, []map[string]any{{}}, CodeInvalidOutput},
		"null item":      {CardinalityMany, []map[string]any{{}}, []map[string]any{nil}, CodeInvalidOutput},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			x := runnerFor(t, c.cardinality, func([]echoIn) []map[string]any { return c.out })
			_, err := x.Run(context.Background(), NodeContext{}, c.items, false)
			var ne *NodeError
			if !errors.As(err, &ne) || ne.Code != c.code || ne.Retryable {
				t.Fatalf("err = %v, want non-retryable %s", err, c.code)
			}
		})
	}

	x := runnerFor(t, CardinalityMany, func([]echoIn) []map[string]any { return nil })
	if out, err := x.Run(context.Background(), NodeContext{}, []map[string]any{{}}, false); err != nil || len(out) != 0 {
		t.Errorf("many may return no item: %v, %v", out, err)
	}
}

func TestLookupSkipsTriggers(t *testing.T) {
	r := sample()
	if _, ok := r.Lookup("github.issue_opened"); ok {
		t.Error("a trigger has no Runner")
	}
	if _, ok := r.Lookup("github.nope"); ok {
		t.Error("unknown type found")
	}
	x, ok := r.Lookup("discord.send_message")
	if !ok || x.Meta.Type != "discord.send_message" || len(x.Inputs) != 1 {
		t.Fatalf("runner = %+v", x)
	}
	http := &fakeHTTP{}
	r = NewRegistry()
	r.AddService(Service{ID: "discord", Auth: AuthOAuth2})
	Register(r, func(nc NodeContext) Node[sendIn, sendOut] { return sendMessage{ctx: nc} })
	x, _ = r.Lookup("discord.send_message")
	out, err := x.Run(context.Background(), NodeContext{HTTP: http}, []map[string]any{{"content": "hi"}}, false)
	if err != nil || out[0]["messageId"] != "m_1" || http.calls != 1 {
		t.Fatalf("out = %v, err = %v, calls = %d: the instance gets nc", out, err, http.calls)
	}
}
