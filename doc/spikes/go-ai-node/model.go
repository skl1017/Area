// Package ainode is a spike of an AI node living inside the Go Worker.
package ainode

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"fmt"
	"os"
	"strings"
	"sync"
	"time"

	"github.com/anthropics/anthropic-sdk-go"
	"github.com/openai/openai-go"
)

// Request is everything sent to a model, so a dry run can show it.
type Request struct {
	Model     string `json:"model"`
	System    string `json:"system"`
	Prompt    string `json:"prompt"`
	MaxTokens int    `json:"maxTokens"`
}

type Response struct {
	Text   string `json:"text"`
	Model  string `json:"model"`
	Cached bool   `json:"cached"`
}

// Model is the abstraction: the engine never depends on one provider.
type Model interface {
	Complete(ctx context.Context, r Request) (Response, error)
}

// Deterministic is the local implementation: same input, same output,
// nothing leaves the machine (AI-NODE 3, shared with AI-MULTIMODAL / AI-EVAL).
type Deterministic struct{}

func (Deterministic) Complete(_ context.Context, r Request) (Response, error) {
	sum := sha256.Sum256([]byte(r.System + "\x00" + r.Prompt))
	label := []string{"bug", "feature", "question"}[sum[0]%3]
	return Response{Text: label, Model: "deterministic-v1"}, nil
}

type Anthropic struct{ client anthropic.Client }

func (a Anthropic) Complete(ctx context.Context, r Request) (Response, error) {
	msg, err := a.client.Messages.New(ctx, anthropic.MessageNewParams{
		Model:     anthropic.Model(r.Model),
		MaxTokens: int64(r.MaxTokens),
		System:    []anthropic.TextBlockParam{{Text: r.System}},
		Messages:  []anthropic.MessageParam{anthropic.NewUserMessage(anthropic.NewTextBlock(r.Prompt))},
	})
	if err != nil {
		return Response{}, err
	}
	var b strings.Builder
	for _, c := range msg.Content {
		b.WriteString(c.Text)
	}
	return Response{Text: b.String(), Model: string(msg.Model)}, nil
}

type OpenAI struct{ client openai.Client }

func (o OpenAI) Complete(ctx context.Context, r Request) (Response, error) {
	res, err := o.client.Chat.Completions.New(ctx, openai.ChatCompletionNewParams{
		Model:     r.Model,
		MaxTokens: openai.Int(int64(r.MaxTokens)),
		Messages:  []openai.ChatCompletionMessageParamUnion{openai.SystemMessage(r.System), openai.UserMessage(r.Prompt)},
	})
	if err != nil {
		return Response{}, err
	}
	return Response{Text: res.Choices[0].Message.Content, Model: res.Model}, nil
}

// FromConfig switches implementation by configuration only (AI-NODE 2).
func FromConfig() (Model, error) {
	switch p := os.Getenv("AI_PROVIDER"); p {
	case "", "deterministic":
		return Deterministic{}, nil
	case "anthropic":
		return Anthropic{client: anthropic.NewClient()}, nil // reads ANTHROPIC_API_KEY
	case "openai":
		return OpenAI{client: openai.NewClient()}, nil // reads OPENAI_API_KEY
	default:
		return nil, fmt.Errorf("unknown AI_PROVIDER %q", p)
	}
}

// Limit errors carry the message shown to the user (AI-NODE 4).
type LimitError struct{ Code, UserMessage string }

func (e *LimitError) Error() string { return e.Code + ": " + e.UserMessage }

// Guarded wraps any Model with cost controls, a cache and a dry run.
type Guarded struct {
	Inner        Model
	MaxPromptLen int
	Timeout      time.Duration
	QuotaPerDay  int
	DryRun       bool

	mu    sync.Mutex
	cache map[string]Response
	used  map[string]int // userID+day -> calls
	Calls int            // outbound calls actually made
}

var ErrDryRun = errors.New("dry run: request not sent")

func (g *Guarded) Complete(ctx context.Context, userID string, r Request) (Response, *Request, error) {
	if len(r.Prompt) > g.MaxPromptLen {
		return Response{}, nil, &LimitError{"SIZE_LIMIT", fmt.Sprintf("Le texte dépasse %d caractères.", g.MaxPromptLen)}
	}
	if g.DryRun {
		return Response{}, &r, ErrDryRun
	}
	key := cacheKey(r)
	g.mu.Lock()
	if g.cache == nil {
		g.cache, g.used = map[string]Response{}, map[string]int{}
	}
	if res, ok := g.cache[key]; ok {
		g.mu.Unlock()
		res.Cached = true
		return res, nil, nil // identical work: no second outbound call (AI-NODE 5)
	}
	day := userID + time.Now().Format("2006-01-02")
	if g.used[day] >= g.QuotaPerDay {
		g.mu.Unlock()
		return Response{}, nil, &LimitError{"QUOTA", fmt.Sprintf("Quota de %d appels par jour atteint.", g.QuotaPerDay)}
	}
	g.used[day]++
	g.Calls++
	g.mu.Unlock()

	ctx, cancel := context.WithTimeout(ctx, g.Timeout)
	defer cancel()
	res, err := g.Inner.Complete(ctx, r)
	if errors.Is(err, context.DeadlineExceeded) {
		return Response{}, nil, &LimitError{"TIMEOUT", fmt.Sprintf("Le modèle n'a pas répondu en %s.", g.Timeout)}
	}
	if err != nil {
		return Response{}, nil, err
	}
	g.mu.Lock()
	g.cache[key] = res
	g.mu.Unlock()
	return res, nil, nil
}

func cacheKey(r Request) string {
	h := sha256.Sum256([]byte(fmt.Sprintf("%s\x00%s\x00%s\x00%d", r.Model, r.System, r.Prompt, r.MaxTokens)))
	return hex.EncodeToString(h[:])
}
