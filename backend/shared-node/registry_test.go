package sharednode

import (
	"context"
	"encoding/json"
	"regexp"
	"slices"
	"strings"
	"testing"
	"time"
)

// fake is a node whose Meta is given, to register any declaration.
type fake[T, U any] struct{ meta Meta }

func (f fake[T, U]) Meta() Meta                             { return f.meta }
func (fake[T, U]) Run(context.Context, []T) ([]U, error)    { return nil, nil }
func (fake[T, U]) DryRun(context.Context, []T) ([]U, error) { return nil, nil }

func node[T, U any](m Meta) func(NodeContext) Node[T, U] {
	return func(NodeContext) Node[T, U] { return fake[T, U]{m} }
}

func newExtract(NodeContext) Node[extractIn, map[string]any] { return extract{} }
func newSend(NodeContext) Node[sendIn, sendOut]              { return sendMessage{} }
func newIssueOpened(NodeContext) TriggerNode[repoConfig, issue] {
	return issueOpened{}
}

var createIssue = Meta{Type: "github.create_issue", Service: "github", Kind: KindReaction, Version: 1,
	Cardinality: CardinalityOne, Requires: &Requires{Connection: "github", Scopes: []string{"repo", "read:org"}}}

func sample() *Registry {
	r := NewRegistry()
	r.AddService(Service{ID: "github", Auth: AuthOAuth2})
	r.AddService(Service{ID: "ai", Auth: AuthNone})
	r.AddService(Service{ID: "discord", Auth: AuthOAuth2})
	RegisterTrigger(r, newIssueOpened)
	Register(r, node[sendIn, sendOut](createIssue))
	Register(r, newSend)
	Register(r, newExtract)
	return r
}

func TestToCatalog(t *testing.T) {
	c, err := sample().ToCatalog()
	if err != nil {
		t.Fatal(err)
	}
	if c.SchemaVersion != "1.0" {
		t.Errorf("schemaVersion %q", c.SchemaVersion)
	}
	if !regexp.MustCompile(`^sha256:[0-9a-f]{64}$`).MatchString(c.CatalogHash) {
		t.Errorf("catalogHash %q", c.CatalogHash)
	}

	var ids []string
	for _, s := range c.Services {
		ids = append(ids, s.ID)
	}
	if !slices.Equal(ids, []string{"ai", "discord", "github"}) {
		t.Fatalf("services not sorted: %v", ids)
	}
	ai, discord, github := c.Services[0], c.Services[1], c.Services[2]

	if github.NameKey != "services.github.name" || github.Auth.Type != AuthOAuth2 {
		t.Errorf("github: %+v", github)
	}
	if !slices.Equal(github.Auth.Scopes, []string{"read:org", "repo"}) {
		t.Errorf("scopes are the sorted union of the nodes': %v", github.Auth.Scopes)
	}
	if len(github.Nodes) != 2 || github.Nodes[0].Type != "github.create_issue" ||
		github.Nodes[1].Type != "github.issue_opened" || github.Nodes[1].Kind != KindTrigger {
		t.Errorf("github nodes: %+v", github.Nodes)
	}
	if in := github.Nodes[1].Inputs; len(in) != 1 || in[0].Key != "repo" || !in[0].HasOptions {
		t.Errorf("trigger inputs: %+v", in)
	}

	if !ai.Nodes[0].DynamicOutputs || ai.Nodes[0].Outputs == nil || len(ai.Nodes[0].Outputs) != 0 {
		t.Errorf("per-instance outputs: %+v", ai.Nodes[0])
	}
	if discord.Auth.Scopes == nil || discord.Nodes[0].DynamicOutputs {
		t.Errorf("discord: %+v", discord)
	}
}

// Every field CatalogNode requires in workflow.openapi.yaml, and nothing else.
func TestCatalogNodeJSON(t *testing.T) {
	c, err := sample().ToCatalog()
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(c.Services[1])
	if err != nil {
		t.Fatal(err)
	}
	want := `{"id":"discord","nameKey":"services.discord.name","auth":{"type":"oauth2","scopes":[]},"nodes":[` +
		`{"type":"discord.send_message","kind":"reaction","version":1,"cardinality":"one",` +
		`"requires":{"connection":"discord","scopes":[]},` +
		`"nameKey":"discord.send_message.name","descriptionKey":"discord.send_message.description",` +
		`"inputs":[{"key":"content","type":"string","required":true,"templatable":true,"secret":false,` +
		`"labelKey":"discord.content","hasOptions":false}],` +
		`"outputs":[{"key":"messageId","type":"string","labelKey":"discord.message_id"}]}]}`
	if string(b) != want {
		t.Fatalf("service json:\n got %s\nwant %s", b, want)
	}

	b, err = json.Marshal(c.Services[0].Nodes[0])
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"outputs":[],"dynamicOutputs":true`) ||
		!strings.Contains(string(b), `"hasOptions":false,"outputKeys":true}`) {
		t.Fatalf("dynamic node json: %s", b)
	}
}

func TestCatalogHash(t *testing.T) {
	a, _ := sample().ToCatalog()
	b, _ := sample().ToCatalog()
	if a.CatalogHash != b.CatalogHash {
		t.Fatalf("the same nodes give two hashes: %s %s", a.CatalogHash, b.CatalogHash)
	}

	r := sample()
	bumped := createIssue
	bumped.Type, bumped.Version = "github.close_issue", 2
	Register(r, node[sendIn, sendOut](bumped))
	c, err := r.ToCatalog()
	if err != nil {
		t.Fatal(err)
	}
	if c.CatalogHash == a.CatalogHash {
		t.Fatal("a new node must change the hash")
	}

	hashWith := func(label string) string {
		r := sample()
		r.AddTranslations("fr", map[string]string{"services.ai.name": label})
		c, err := r.ToCatalog()
		if err != nil {
			t.Fatal(err)
		}
		return c.CatalogHash
	}
	if hashWith("IA") == hashWith("Intelligence artificielle") || hashWith("IA") == a.CatalogHash {
		t.Fatal("a changed label must change the hash, the ETag of the translations too")
	}
}

func TestRequiresWithoutScopes(t *testing.T) {
	r := NewRegistry()
	r.AddService(Service{ID: "discord", Auth: AuthOAuth2})
	m := Meta{Type: "discord.post", Service: "discord", Kind: KindReaction, Version: 1,
		Cardinality: CardinalityOne, Requires: &Requires{Connection: "discord"}}
	Register(r, node[sendIn, sendOut](m))
	c, err := r.ToCatalog()
	if err != nil {
		t.Fatal(err)
	}
	b, err := json.Marshal(c.Services[0].Nodes[0])
	if err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(string(b), `"requires":{"connection":"discord","scopes":[]}`) {
		t.Fatalf("scopes must be a list: %s", b)
	}
	if m.Requires.Scopes != nil {
		t.Fatal("the node's own Requires must not be changed")
	}
}

type pickIn struct {
	Mode string `json:"mode" area:"required,enum=fast|slow,label=x.pick.mode"`
}

type badIn struct {
	Mode string `json:"mode" area:"requird,label=x.mode"`
}

func TestI18nKeys(t *testing.T) {
	r := NewRegistry()
	r.AddService(Service{ID: "x", Auth: AuthNone})
	Register(r, node[pickIn, sendOut](Meta{Type: "x.pick", Service: "x", Kind: KindReaction,
		Version: 1, Cardinality: CardinalityOne}))
	c, err := r.ToCatalog()
	if err != nil {
		t.Fatal(err)
	}
	want := []string{"discord.message_id", "services.x.name", "x.pick.description", "x.pick.mode",
		"x.pick.mode.fast", "x.pick.mode.slow", "x.pick.name"}
	if got := c.I18nKeys(); !slices.Equal(got, want) {
		t.Fatalf("keys:\n got %v\nwant %v", got, want)
	}
}

func TestRegistryRejects(t *testing.T) {
	reaction := Meta{Type: "discord.post", Service: "discord", Kind: KindReaction, Version: 1,
		Cardinality: CardinalityOne, Requires: &Requires{Connection: "discord"}}
	with := func(edit func(*Meta)) Meta {
		m := reaction
		edit(&m)
		return m
	}
	cases := []struct {
		name string
		add  func(r *Registry)
		want string
	}{
		{"duplicate node", func(r *Registry) { Register(r, newSend) }, `"discord.send_message": registered twice`},
		{"bad type", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Type = "discord.Post" })))
		}, "type must match"},
		{"type of another service", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Type = "github.post" })))
		}, `must start with its service "discord."`},
		{"undeclared service", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Type, m.Service = "slack.post", "slack" })))
		}, `service "slack" is not declared`},
		{"trigger through Register", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Kind = KindTrigger })))
		}, "Register takes a reaction or a condition"},
		{"reaction through RegisterTrigger", func(r *Registry) {
			RegisterTrigger(r, func(NodeContext) TriggerNode[repoConfig, issue] { return badTrigger{reaction} })
		}, "RegisterTrigger takes a trigger"},
		{"version 0", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Version = 0 })))
		}, "version must be at least 1"},
		{"no cardinality", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Cardinality = "" })))
		}, "unknown cardinality"},
		{"connection without auth", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Requires = &Requires{Connection: "core"} })))
		}, `connection "core" has no auth`},
		{"undeclared connection", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Requires = &Requires{Connection: "slack"} })))
		}, `connection "slack" is not a declared service`},
		{"bad tag", func(r *Registry) { Register(r, node[badIn, sendOut](reaction)) }, `unknown area option "requird"`},
		{"config not a struct", func(r *Registry) { Register(r, node[string, sendOut](reaction)) },
			"configuration must be a struct"},
		{"items not a struct", func(r *Registry) { Register(r, node[sendIn, map[string]any](reaction)) },
			"tag an input outputs"},
		{"output keys with struct items", func(r *Registry) { Register(r, node[extractIn, sendOut](reaction)) },
			"its items must not be a struct"},
		{"two output keys inputs", func(r *Registry) { Register(r, node[twoKeysIn, map[string]any](reaction)) },
			"only one input can be tagged outputs"},
		{"service without nodes", func(r *Registry) { r.AddService(Service{ID: "slack", Auth: AuthOAuth2}) },
			`service "slack": no node registered`},
		{"service declared twice", func(r *Registry) { r.AddService(Service{ID: "core", Auth: AuthNone}) },
			`service "core": declared twice`},
		{"unknown auth", func(r *Registry) { r.AddService(Service{ID: "slack", Auth: "apikey"}) },
			`unknown auth type "apikey"`},
		{"constructor using the context", func(r *Registry) { Register(r, newLogging) },
			"newLogging: panic with a zero NodeContext"},
		{"oauth2 node without requires", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Requires = nil })))
		}, `service "discord" is oauth2, the node must declare requires`},
		{"options without provider", func(r *Registry) { Register(r, node[repoConfig, sendOut](reaction)) },
			"implement OptionsProvider"},
		{"condition without result", func(r *Registry) {
			Register(r, node[sendIn, sendOut](with(func(m *Meta) { m.Kind = KindCondition })))
		}, `a condition must publish a boolean "result"`},
		{"translations given twice", func(r *Registry) {
			r.AddTranslations("fr", nil)
			r.AddTranslations("fr", nil)
		}, `translations "fr": given twice`},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			r := NewRegistry()
			r.AddService(Service{ID: "core", Auth: AuthNone})
			r.AddService(Service{ID: "discord", Auth: AuthOAuth2})
			Register(r, node[sendIn, sendOut](Meta{Type: "core.noop", Service: "core", Kind: KindReaction,
				Version: 1, Cardinality: CardinalityOne}))
			Register(r, newSend)
			if err := r.Err(); err != nil {
				t.Fatalf("the base registry is valid: %v", err)
			}
			c.add(r)
			_, err := r.ToCatalog()
			if err == nil || !strings.Contains(err.Error(), c.want) {
				t.Fatalf("want an error with %q, got %v", c.want, err)
			}
		})
	}
}

type twoKeysIn struct {
	A []string `json:"a" area:"outputs,label=x.a"`
	B []string `json:"b" area:"outputs,label=x.b"`
}

type badTrigger struct{ meta Meta }

func (b badTrigger) Meta() Meta                { return b.meta }
func (badTrigger) PollInterval() time.Duration { return DefaultPollInterval }
func (badTrigger) Poll(context.Context, repoConfig, string) ([]TriggerEvent[issue], string, error) {
	return nil, "", nil
}

// newLogging uses its context at construction, which the registry gives zero.
func newLogging(c NodeContext) Node[sendIn, sendOut] {
	c.Log.Info("built")
	return fake[sendIn, sendOut]{}
}
