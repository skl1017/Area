package ainode

import (
	"context"
	"errors"
	"testing"
	"time"
)

type slow struct{ d time.Duration }

func (s slow) Complete(ctx context.Context, r Request) (Response, error) {
	select {
	case <-time.After(s.d):
		return Response{Text: "late"}, nil
	case <-ctx.Done():
		return Response{}, ctx.Err()
	}
}

var req = Request{Model: "m", System: "Classify the issue: bug, feature or question.", Prompt: "Prod is down", MaxTokens: 10}

func TestDeterministicIsReproducible(t *testing.T) {
	a, _ := Deterministic{}.Complete(context.Background(), req)
	b, _ := Deterministic{}.Complete(context.Background(), req)
	if a != b {
		t.Fatalf("%v != %v", a, b)
	}
	t.Logf("label=%s", a.Text)
}

func TestProviderSwitchIsConfiguration(t *testing.T) {
	for _, p := range []string{"deterministic", "anthropic", "openai"} {
		t.Setenv("AI_PROVIDER", p)
		m, err := FromConfig()
		if err != nil {
			t.Fatal(err)
		}
		t.Logf("%s -> %T", p, m)
	}
}

func TestCacheQuotaSizeTimeoutDryRun(t *testing.T) {
	ctx := context.Background()
	g := &Guarded{Inner: Deterministic{}, MaxPromptLen: 50, Timeout: time.Second, QuotaPerDay: 2}

	g.Complete(ctx, "u1", req)
	res, _, _ := g.Complete(ctx, "u1", req)
	if !res.Cached || g.Calls != 1 {
		t.Fatalf("cache: cached=%v calls=%d", res.Cached, g.Calls)
	}

	r2 := req
	r2.Prompt = "Add dark mode"
	g.Complete(ctx, "u1", r2)
	r3 := req
	r3.Prompt = "How do I log in?"
	_, _, err := g.Complete(ctx, "u1", r3)
	var le *LimitError
	if !errors.As(err, &le) || le.Code != "QUOTA" {
		t.Fatalf("quota: %v", err)
	}
	t.Logf("user sees: %s", le.UserMessage)

	big := req
	big.Prompt = string(make([]byte, 51))
	if _, _, err := g.Complete(ctx, "u2", big); !errors.As(err, &le) || le.Code != "SIZE_LIMIT" {
		t.Fatalf("size: %v", err)
	}
	t.Logf("user sees: %s", le.UserMessage)

	gs := &Guarded{Inner: slow{2 * time.Second}, MaxPromptLen: 50, Timeout: 100 * time.Millisecond, QuotaPerDay: 5}
	if _, _, err := gs.Complete(ctx, "u3", req); !errors.As(err, &le) || le.Code != "TIMEOUT" {
		t.Fatalf("timeout: %v", err)
	}
	t.Logf("user sees: %s", le.UserMessage)

	gd := &Guarded{Inner: Deterministic{}, MaxPromptLen: 50, Timeout: time.Second, QuotaPerDay: 5, DryRun: true}
	_, sent, err := gd.Complete(ctx, "u4", req)
	if !errors.Is(err, ErrDryRun) || sent == nil || gd.Calls != 0 {
		t.Fatalf("dry run: %v %v", sent, err)
	}
	t.Logf("dry run would send: %+v", *sent)
}
