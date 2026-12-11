package sharednode

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"strconv"
	"strings"
	"testing"
	"time"
)

type extractIn struct {
	Text   string   `json:"text" area:"required,templatable,label=ai.extract.text"`
	Fields []string `json:"fields" area:"required,label=ai.extract.fields"`
}

type extract struct{}

var (
	_ Node[extractIn, map[string]any] = extract{}
	_ DynamicOutputs[extractIn]       = extract{}
)

func (extract) Meta() Meta {
	return Meta{Type: "ai.extract", Service: "ai", Kind: KindReaction, Version: 1, Cardinality: CardinalityOne}
}

func (extract) OutputsFor(cfg extractIn) ([]Output, error) {
	out := make([]Output, len(cfg.Fields))
	for i, f := range cfg.Fields {
		out[i] = Output{Key: f, Type: TypeString, LabelKey: "ai.extract.field"}
	}
	return out, nil
}

func (extract) Run(_ context.Context, items []extractIn) ([]map[string]any, error) {
	out := make([]map[string]any, len(items))
	for i, it := range items {
		out[i] = map[string]any{}
		for _, f := range it.Fields {
			out[i][f] = strings.ToUpper(f) + ":" + it.Text
		}
	}
	return out, nil
}

func (extract) DryRun(_ context.Context, items []extractIn) ([]map[string]any, error) {
	out := make([]map[string]any, len(items))
	for i, it := range items {
		out[i] = map[string]any{}
		for _, f := range it.Fields {
			out[i][f] = ""
		}
	}
	return out, nil
}

func TestOutputsDeclaredPerInstance(t *testing.T) {
	var n Node[extractIn, map[string]any] = extract{}
	if static, err := OutputsOf[map[string]any](); static != nil || err != nil {
		t.Fatalf("a map declares no static output: %v %v", static, err)
	}
	dyn, ok := n.(DynamicOutputs[extractIn])
	if !ok {
		t.Fatal("extract should implement DynamicOutputs")
	}
	outs, err := dyn.OutputsFor(extractIn{Fields: []string{"customer", "priority"}})
	if err != nil || len(outs) != 2 || outs[0].Key != "customer" || outs[1].Key != "priority" {
		t.Fatalf("outputs: %+v %v", outs, err)
	}
	res, err := n.Run(context.Background(), []extractIn{{Text: "x", Fields: []string{"customer"}}})
	if err != nil || len(res) != 1 || res[0]["customer"] != "CUSTOMER:x" {
		t.Fatalf("run: %v %v", res, err)
	}
}

type sendIn struct {
	Content string `json:"content" area:"required,templatable,label=discord.content"`
}

type sendOut struct {
	MessageID string `json:"messageId" area:"label=discord.message_id"`
}

type sendMessage struct{ ctx NodeContext }

var _ Node[sendIn, sendOut] = sendMessage{}

func (sendMessage) Meta() Meta {
	return Meta{Type: "discord.send_message", Service: "discord", Kind: KindReaction, Version: 1, Cardinality: CardinalityOne,
		Requires: &Requires{Connection: "discord"}}
}

func (n sendMessage) Run(ctx context.Context, items []sendIn) ([]sendOut, error) {
	out := make([]sendOut, len(items))
	for i, it := range items {
		req, err := http.NewRequestWithContext(ctx, http.MethodPost, "https://discord.test/messages", strings.NewReader(it.Content))
		if err != nil {
			return nil, err
		}
		res, err := n.ctx.HTTP.Do(req)
		if err != nil {
			return nil, &NodeError{Code: "HTTP", Message: "post failed", Retryable: true, Err: err}
		}
		_ = res.Body.Close()
		out[i].MessageID = res.Header.Get("X-Message-Id")
	}
	return out, nil
}

func (sendMessage) DryRun(_ context.Context, items []sendIn) ([]sendOut, error) {
	out := make([]sendOut, len(items))
	for i := range out {
		out[i].MessageID = "dry-run"
	}
	return out, nil
}

type fakeHTTP struct{ calls int }

func (f *fakeHTTP) Do(*http.Request) (*http.Response, error) {
	f.calls++
	h := http.Header{}
	h.Set("X-Message-Id", "m_1")
	return &http.Response{StatusCode: http.StatusOK, Header: h, Body: http.NoBody}, nil
}

func TestDryRunHasNoEffect(t *testing.T) {
	client := &fakeHTTP{}
	var n Node[sendIn, sendOut] = sendMessage{ctx: NodeContext{HTTP: client}}
	items := []sendIn{{Content: "a"}, {Content: "b"}}

	out, err := n.DryRun(context.Background(), items)
	if err != nil || len(out) != len(items) || client.calls != 0 {
		t.Fatalf("dry run: %v %v, %d provider calls", out, err, client.calls)
	}
	out, err = n.Run(context.Background(), items)
	if err != nil || len(out) != len(items) || out[0].MessageID != "m_1" || client.calls != 2 {
		t.Fatalf("run: %v %v, %d provider calls", out, err, client.calls)
	}
}

type repoConfig struct {
	Repo string `json:"repo" area:"required,options,label=github.repo"`
}

type issue struct {
	Number int    `json:"number" area:"label=github.issue.number"`
	Title  string `json:"title" area:"label=github.issue.title"`
}

type issueOpened struct {
	latest int
}

var (
	_ TriggerNode[repoConfig, issue]   = issueOpened{}
	_ WebhookParser[repoConfig, issue] = issueOpened{}
	_ OptionsProvider                  = issueOpened{}
)

func (issueOpened) Meta() Meta {
	return Meta{Type: "github.issue_opened", Service: "github", Kind: KindTrigger, Version: 1,
		Cardinality: CardinalityOne, Requires: &Requires{Connection: "github", Scopes: []string{"repo"}}}
}

func (issueOpened) PollInterval() time.Duration { return DefaultPollInterval }

func (n issueOpened) Poll(_ context.Context, _ repoConfig, cursor string) ([]TriggerEvent[issue], string, error) {
	next := strconv.Itoa(n.latest)
	if cursor == "" {
		return nil, next, nil
	}
	seen, err := strconv.Atoi(cursor)
	if err != nil {
		return nil, "", NewError(CodeInvalidInput, "bad cursor "+cursor, false)
	}
	var events []TriggerEvent[issue]
	for i := seen + 1; i <= n.latest; i++ {
		events = append(events, TriggerEvent[issue]{Key: fmt.Sprintf("%d:opened", i), Data: issue{Number: i}})
	}
	return events, next, nil
}

func (issueOpened) ParseWebhook(_ context.Context, _ repoConfig, req RawRequest) ([]TriggerEvent[issue], error) {
	if req.Headers.Get("X-Hub-Signature-256") == "" {
		return nil, NewError("INVALID_SIGNATURE", "missing signature", false)
	}
	var data issue
	if err := json.Unmarshal(req.Body, &data); err != nil {
		return nil, &NodeError{Code: CodeInvalidInput, Message: "bad payload", Err: err}
	}
	return []TriggerEvent[issue]{{Key: fmt.Sprintf("%d:opened", data.Number), Data: data}}, nil
}

func (issueOpened) Options(_ context.Context, field string) ([]Choice, error) {
	if field != "repo" {
		return nil, nil
	}
	return []Choice{{Value: "acme/api", Label: "acme/api"}}, nil
}

func TestTriggerBaselineThenEvents(t *testing.T) {
	ctx := context.Background()
	var trig TriggerNode[repoConfig, issue] = issueOpened{latest: 41}
	events, cursor, err := trig.Poll(ctx, repoConfig{Repo: "acme/api"}, "")
	if err != nil || len(events) != 0 || cursor != "41" {
		t.Fatalf("baseline: %v %q %v", events, cursor, err)
	}
	trig = issueOpened{latest: 43}
	events, cursor, err = trig.Poll(ctx, repoConfig{}, cursor)
	if err != nil || len(events) != 2 || events[0].Key != "42:opened" || cursor != "43" {
		t.Fatalf("poll: %v %q %v", events, cursor, err)
	}
}

func TestOptionalTriggerInterfaces(t *testing.T) {
	var trig TriggerNode[repoConfig, issue] = issueOpened{}
	wh, ok := trig.(WebhookParser[repoConfig, issue])
	if !ok {
		t.Fatal("issueOpened should implement WebhookParser")
	}
	h := http.Header{}
	h.Set("X-Hub-Signature-256", "sha256=x")
	events, err := wh.ParseWebhook(context.Background(), repoConfig{}, RawRequest{Headers: h, Body: []byte(`{"number":7}`)})
	if err != nil || len(events) != 1 || events[0].Data.Number != 7 {
		t.Fatalf("webhook: %v %v", events, err)
	}
	if _, err := wh.ParseWebhook(context.Background(), repoConfig{}, RawRequest{Headers: http.Header{}}); IsRetryable(err) {
		t.Fatalf("a bad signature must not be retried: %v", err)
	}

	op, ok := trig.(OptionsProvider)
	if !ok {
		t.Fatal("issueOpened should implement OptionsProvider")
	}
	choices, err := op.Options(context.Background(), "repo")
	if err != nil || len(choices) != 1 {
		t.Fatalf("options: %v %v", choices, err)
	}
	if _, ok := any(extract{}).(WebhookParser[extractIn, map[string]any]); ok {
		t.Fatal("extract does not parse webhooks")
	}
}

func TestFileJSONShape(t *testing.T) {
	b, err := json.Marshal(File{Ref: "store://runs/1/a.ogg", MimeType: "audio/ogg", Size: 10})
	if err != nil {
		t.Fatal(err)
	}
	if string(b) != `{"ref":"store://runs/1/a.ogg","mimeType":"audio/ogg","size":10}` {
		t.Fatalf("file: %s", b)
	}
	var f File
	if err := json.Unmarshal(b, &f); err != nil || f.MimeType != "audio/ogg" {
		t.Fatalf("round trip: %+v %v", f, err)
	}
}

func TestNodeError(t *testing.T) {
	cause := errors.New("connection reset")
	wrapped := fmt.Errorf("send: %w", &NodeError{Code: "HTTP", Message: "post failed", Retryable: true, Err: cause})

	var ne *NodeError
	if !errors.As(wrapped, &ne) || ne.Code != "HTTP" {
		t.Fatalf("errors.As: %v", wrapped)
	}
	if !errors.Is(wrapped, cause) {
		t.Fatal("the cause should be unwrapped")
	}
	if got := ne.Error(); got != "HTTP: post failed: connection reset" {
		t.Fatalf("message: %q", got)
	}

	cases := []struct {
		name string
		err  error
		want bool
	}{
		{"nil", nil, false},
		{"retryable node error", wrapped, true},
		{"missing value", NewError(CodeMissingValue, "title", false), false},
		{"timeout", context.DeadlineExceeded, true},
		{"plain error", cause, true},
	}
	for _, c := range cases {
		if got := IsRetryable(c.err); got != c.want {
			t.Errorf("%s: IsRetryable = %v, want %v", c.name, got, c.want)
		}
	}
}

func TestIdempotencyKey(t *testing.T) {
	ctx := NodeContext{RunID: "run_1", NodeID: "node_2"}
	if a, b := ctx.IdempotencyKey(0), ctx.IdempotencyKey(1); a != "run_1:node_2:0" || b != "run_1:node_2:1" {
		t.Fatalf("keys of two items: %q %q", a, b)
	}
	// CardinalityMany: the third item arrives alone, at index 0 of its call.
	ctx.ItemIndex = 2
	if got := ctx.IdempotencyKey(0); got != "run_1:node_2:2" {
		t.Fatalf("key of a single item: %q", got)
	}
}

func TestNilNodeErrorDoesNotPanic(t *testing.T) {
	var ne *NodeError
	var err error = ne
	if IsRetryable(err) {
		t.Fatal("a nil *NodeError must not be retried")
	}
	_ = err.Error()
}

func TestMetaMatchesCatalogNode(t *testing.T) {
	b, err := json.Marshal(Meta{Type: "github.create_issue", Service: "github", Kind: KindReaction,
		Version: 1, Cardinality: CardinalityOne})
	if err != nil {
		t.Fatal(err)
	}
	want := `{"type":"github.create_issue","kind":"reaction","version":1,"cardinality":"one",` +
		`"nameKey":"github.create_issue.name","descriptionKey":"github.create_issue.description"}`
	if string(b) != want {
		t.Fatalf("meta json:\n got %s\nwant %s", b, want)
	}
}

func TestExampleTagsAreValid(t *testing.T) {
	for name, fn := range map[string]func() error{
		"extractIn":  errOf(InputsOf[extractIn]),
		"sendIn":     errOf(InputsOf[sendIn]),
		"sendOut":    errOf(OutputsOf[sendOut]),
		"repoConfig": errOf(InputsOf[repoConfig]),
		"issue":      errOf(OutputsOf[issue]),
	} {
		if err := fn(); err != nil {
			t.Errorf("%s: %v", name, err)
		}
	}
}
