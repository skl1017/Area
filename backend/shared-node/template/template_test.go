package template

import (
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"testing"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

type suite struct {
	Scope     map[string]any      `json:"scope"`
	Declared  map[string][]string `json:"declared"`
	Ancestors []string            `json:"ancestors"`
	Cases     []struct {
		Name     string `json:"name"`
		Template string `json:"template"`
		Required bool   `json:"required"`
		Expect   any    `json:"expect"`
		Error    string `json:"error"`
	} `json:"cases"`
}

// testdata/cases.json is replayed by workflow-service too: one source of truth.
func TestSharedCases(t *testing.T) {
	raw, err := os.ReadFile("testdata/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var s suite
	if err := json.Unmarshal(raw, &s); err != nil {
		t.Fatal(err)
	}
	for _, c := range s.Cases {
		t.Run(c.Name, func(t *testing.T) {
			got, err := func() (any, error) {
				if err := Validate(c.Template, s.Ancestors, s.Declared); err != nil {
					return nil, err
				}
				return Resolve(c.Template, s.Scope, c.Required)
			}()
			if c.Error != "" {
				wantError(t, err, c.Error)
				return
			}
			if err != nil || !reflect.DeepEqual(got, c.Expect) {
				t.Fatalf("want %#v, got %#v (%v)", c.Expect, got, err)
			}
		})
	}
}

func TestResolveInputs(t *testing.T) {
	inputs := []sharednode.Input{
		{Key: "count", Type: sharednode.TypeNumber, Templatable: true, Required: true},
		{Key: "body", Type: sharednode.TypeString, Templatable: true},
		{Key: "raw", Type: sharednode.TypeString},
		{Key: "limit", Type: sharednode.TypeNumber, Templatable: true},
	}
	scope := map[string]any{"trigger": map[string]any{"number": 42.0, "title": "Prod is down"}}
	config := map[string]any{
		"count": "{{ trigger.number }}",
		"body":  "{{ trigger.title }} ({{ trigger.missing }})",
		"raw":   "{{ trigger.title }}",
		"limit": 10.0,
		"extra": "{{ trigger.title }}",
	}

	got, err := ResolveInputs(config, inputs, scope)
	if err != nil {
		t.Fatal(err)
	}
	want := map[string]any{
		"count": 42.0,                  // a single reference keeps its type
		"body":  "Prod is down ()",     // optional and missing: empty string
		"raw":   "{{ trigger.title }}", // not templatable: never read
		"limit": 10.0,                  // not a string: copied
		"extra": "{{ trigger.title }}", // not a declared input: copied
	}
	if !reflect.DeepEqual(got, want) {
		t.Fatalf("want %#v, got %#v", want, got)
	}
	if config["count"] != "{{ trigger.number }}" {
		t.Fatal("the configuration was modified")
	}

	config["count"] = "{{ trigger.missing }}"
	_, err = ResolveInputs(config, inputs, scope)
	wantError(t, err, sharednode.CodeMissingValue)
}

func TestJSONNumberKeepsPrecision(t *testing.T) {
	scope := map[string]any{"trigger": map[string]any{"id": json.Number("9007199254740993")}}
	got, err := Resolve("id={{ trigger.id }}", scope, true)
	if err != nil || got != "id=9007199254740993" {
		t.Fatalf("got %#v (%v)", got, err)
	}
}

func TestFileInsideAStringIsJSON(t *testing.T) {
	f := sharednode.File{Ref: "s3://a", MimeType: "image/png", Size: 3}
	scope := map[string]any{"n": map[string]any{"file": f}}
	got, err := Resolve("{{ n.file }}", scope, true)
	if err != nil || got != f {
		t.Fatalf("a single reference must keep the File, got %#v (%v)", got, err)
	}
	got, err = Resolve("f={{ n.file }}", scope, true)
	if err != nil || got != `f={"ref":"s3://a","mimeType":"image/png","size":3}` {
		t.Fatalf("got %#v (%v)", got, err)
	}
}

func wantError(t *testing.T, err error, code string) {
	t.Helper()
	var ne *sharednode.NodeError
	if !errors.As(err, &ne) || ne.Code != code {
		t.Fatalf("want %s, got %v", code, err)
	}
	if sharednode.IsRetryable(err) {
		t.Fatalf("%s must not be retryable", code)
	}
}

func FuzzParseNeverPanics(f *testing.F) {
	for _, s := range []string{"{{ a.b }} {{", "{{}}", "}}{{", "{{ a.b.c }}x{{ d.e }}", "{{{{ a.b }}}}"} {
		f.Add(s)
	}
	f.Fuzz(func(_ *testing.T, s string) { _, _ = Parse(s) })
}
