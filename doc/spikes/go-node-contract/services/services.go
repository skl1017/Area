// Package services holds a few real-looking nodes to stress the contract.
package services

import (
	"fmt"
	"strings"

	"github.com/area/spikes/go-node-contract/nodes"
)

// --- github.issue_opened (trigger) ---

type RepoConfig struct {
	Repo string `json:"repo" area:"required,label=github.repo"`
}

type Issue struct {
	Number int      `json:"number"`
	Title  string   `json:"title"`
	Labels []string `json:"labels"`
	URL    string   `json:"url"`
}

type IssueOpened struct{ ctx nodes.Context }

func (IssueOpened) Meta() nodes.Meta {
	return nodes.Meta{Type: "github.issue_opened", Service: "github", Kind: nodes.KindTrigger, Version: 1, Cardinality: "many",
		Requires: &nodes.Requires{Service: "github", Scopes: []string{"repo"}}}
}

// Poll fakes the GitHub API: the cursor is the last issue number seen.
func (n IssueOpened) Poll(cfg RepoConfig, cursor string) ([]nodes.TriggerEvent[Issue], string, error) {
	if cursor == "" {
		return nil, "41", nil // baseline: history is never replayed
	}
	issue := Issue{Number: 42, Title: "Prod is down", Labels: []string{"critical"}, URL: "https://github.com/" + cfg.Repo + "/issues/42"}
	return []nodes.TriggerEvent[Issue]{{Key: fmt.Sprintf("%d:opened", issue.Number), Data: issue}}, "42", nil
}

// --- discord.send_message (reaction) ---

type SendMessageIn struct {
	WebhookURL string `json:"webhookUrl" area:"required,secret,label=discord.webhook"`
	Content    string `json:"content" area:"required,templatable,label=discord.content"`
}

type SendMessageOut struct {
	Status int `json:"status"`
}

type SendMessage struct{ ctx nodes.Context }

func NewSendMessage(ctx nodes.Context) nodes.Node[SendMessageIn, SendMessageOut] { return SendMessage{ctx} }

func (SendMessage) Meta() nodes.Meta {
	return nodes.Meta{Type: "discord.send_message", Service: "discord", Kind: nodes.KindReaction, Version: 1, Cardinality: "one"}
}

func (n SendMessage) Run(items []SendMessageIn) ([]SendMessageOut, error) {
	out := make([]SendMessageOut, 0, len(items))
	for _, it := range items {
		status, err := n.ctx.HTTP.Post(it.WebhookURL, map[string]string{"content": it.Content})
		if err != nil {
			return nil, &nodes.NodeError{Code: "HTTP", Message: err.Error(), Retryable: true}
		}
		out = append(out, SendMessageOut{Status: status})
	}
	return out, nil
}

// --- core.condition ---

type ConditionIn struct {
	Left     []string `json:"left" area:"required,templatable,label=core.left"`
	Operator string   `json:"operator" area:"required,label=core.operator"`
	Right    string   `json:"right" area:"required,templatable,label=core.right"`
}

type ConditionOut struct {
	Result bool `json:"result"`
}

type Condition struct{}

func (Condition) Meta() nodes.Meta {
	return nodes.Meta{Type: "core.condition", Service: "core", Kind: nodes.KindCondition, Version: 1, Cardinality: "one"}
}

func (Condition) Run(items []ConditionIn) ([]ConditionOut, error) {
	out := make([]ConditionOut, len(items))
	for i, it := range items {
		if it.Operator != "contains" {
			return nil, &nodes.NodeError{Code: "UNSUPPORTED_OPERATOR", Message: it.Operator}
		}
		for _, v := range it.Left {
			if v == it.Right {
				out[i].Result = true
			}
		}
	}
	return out, nil
}

// --- ai.extract: published keys declared per instance (AI-NODE 8) ---

type ExtractIn struct {
	Text   string   `json:"text" area:"required,templatable,label=ai.text"`
	Fields []string `json:"fields" area:"required,label=ai.fields"`
}

type Extract struct{}

func (Extract) Meta() nodes.Meta {
	return nodes.Meta{Type: "ai.extract", Service: "ai", Kind: nodes.KindReaction, Version: 1, Cardinality: "one"}
}

// OutputsFor declares one output per field chosen by the user.
func (Extract) OutputsFor(cfg ExtractIn) []nodes.Field {
	out := make([]nodes.Field, len(cfg.Fields))
	for i, f := range cfg.Fields {
		out[i] = nodes.Field{Key: f, Type: "string", LabelKey: "ai.extract.field"}
	}
	return out
}

// Run is the deterministic implementation: no model called.
func (Extract) Run(items []ExtractIn) ([]map[string]any, error) {
	out := make([]map[string]any, len(items))
	for i, it := range items {
		m := map[string]any{}
		for _, f := range it.Fields {
			m[f] = strings.ToUpper(f) + ":" + it.Text
		}
		out[i] = m
	}
	return out, nil
}

// --- ai.transcribe: consumes a File produced by an earlier node ---

type TranscribeIn struct {
	Audio nodes.File `json:"audio" area:"required,templatable,label=ai.audio"`
}

type TranscribeOut struct {
	Text string `json:"text"`
}

type Transcribe struct{}

func (Transcribe) Meta() nodes.Meta {
	return nodes.Meta{Type: "ai.transcribe", Service: "ai", Kind: nodes.KindReaction, Version: 1, Cardinality: "one"}
}

func (Transcribe) Run(items []TranscribeIn) ([]TranscribeOut, error) {
	out := make([]TranscribeOut, len(items))
	for i, it := range items {
		if it.Audio.MimeType != "audio/ogg" {
			return nil, &nodes.NodeError{Code: "UNSUPPORTED_FORMAT", Message: it.Audio.MimeType}
		}
		out[i].Text = "transcript of " + it.Audio.Ref
	}
	return out, nil
}

// Register wires every node at start up: the only list in the codebase.
func Register(r *nodes.Registry) {
	nodes.RegisterTrigger(r, func(c nodes.Context) nodes.TriggerNode[RepoConfig, Issue] { return IssueOpened{c} })
	nodes.Register(r, NewSendMessage)
	nodes.Register(r, func(nodes.Context) nodes.Node[ConditionIn, ConditionOut] { return Condition{} })
	nodes.Register(r, func(nodes.Context) nodes.Node[ExtractIn, map[string]any] { return Extract{} })
	nodes.Register(r, func(nodes.Context) nodes.Node[TranscribeIn, TranscribeOut] { return Transcribe{} })
}
