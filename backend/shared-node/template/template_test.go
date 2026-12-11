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
			var got any
			err := Validate(c.Template, s.Ancestors, s.Declared)
			if err == nil {
				got, err = Resolve(c.Template, s.Scope, c.Required)
			}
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
	want := map[string]any{"ref": "s3://a", "mimeType": "image/png", "size": json.Number("3")}
	if err != nil || !reflect.DeepEqual(got, want) {
		t.Fatalf("a single reference must keep the File as JSON, got %#v (%v)", got, err)
	}
	got, err = Resolve("f={{ n.file }}", scope, true)
	if err != nil || got != `f={"mimeType":"image/png","ref":"s3://a","size":3}` {
		t.Fatalf("got %#v (%v)", got, err)
	}
}

func TestGoValuesAreReadAsJSON(t *testing.T) {
	scope := map[string]any{
		"n": map[string]any{
			"file":   sharednode.File{Ref: "s3://a"},
			"tags":   map[string]string{"k": "v"},
			"labels": []string(nil),
			"ptr":    (*sharednode.File)(nil),
		},
	}
	for tpl, want := range map[string]any{"{{ n.file.ref }}": "s3://a", "{{ n.tags.k }}": "v"} {
		if got, err := Resolve(tpl, scope, true); err != nil || got != want {
			t.Fatalf("%s: want %#v, got %#v (%v)", tpl, want, got, err)
		}
	}
	for _, tpl := range []string{"{{ n.labels }}", "x={{ n.labels }}", "{{ n.ptr }}", "{{ n.ptr.ref }}", "{{ n.file.Ref }}"} {
		_, err := Resolve(tpl, scope, true)
		wantError(t, err, sharednode.CodeMissingValue)
	}
}

func TestResolvedValueIsACopy(t *testing.T) {
	author := map[string]any{"login": "octocat"}
	scope := map[string]any{"trigger": map[string]any{"author": author}}
	got, err := Resolve("{{ trigger.author }}", scope, true)
	if err != nil {
		t.Fatal(err)
	}
	got.(map[string]any)["login"] = "x"
	if author["login"] != "octocat" {
		t.Fatal("the scope was modified through the resolved value")
	}
}

func TestInputsAreFittedToTheirType(t *testing.T) {
	scope := map[string]any{"t": map[string]any{
		"n": 42.0, "s": "7", "b": "true", "tags": []any{"a"}, "o": map[string]any{"k": 1.0}, "e": "",
		"f": map[string]any{"ref": "s3://a"},
	}}
	cases := []struct {
		typ      sharednode.FieldType
		required bool
		tpl      string
		want     any // nil: the key is left unset
		err      string
	}{
		{sharednode.TypeString, true, "{{ t.n }}", "42", ""},
		{sharednode.TypeURL, true, "{{ t.tags }}", `["a"]`, ""},
		{sharednode.TypeNumber, true, "{{ t.n }}", 42.0, ""},
		{sharednode.TypeNumber, true, "{{ t.s }}0", json.Number("70"), ""},
		{sharednode.TypeNumber, true, "{{ t.tags }}", nil, sharednode.CodeInvalidInput},
		{sharednode.TypeNumber, true, "{{ t.e }}", nil, sharednode.CodeInvalidInput},
		{sharednode.TypeNumber, false, "{{ t.missing }}", nil, ""},
		{sharednode.TypeBoolean, true, "{{ t.b }}", true, ""},
		{sharednode.TypeBoolean, true, "{{ t.s }}", nil, sharednode.CodeInvalidInput},
		{sharednode.TypeArray, true, "{{ t.tags }}", []any{"a"}, ""},
		{sharednode.TypeArray, true, "{{ t.s }}", nil, sharednode.CodeInvalidInput},
		{sharednode.TypeArray, false, "{{ t.missing }}", nil, ""},
		{sharednode.TypeObject, true, "{{ t.o }}", map[string]any{"k": 1.0}, ""},
		{sharednode.TypeObject, true, "{{ t.tags }}", nil, sharednode.CodeInvalidInput},
		{sharednode.TypeFile, true, "{{ t.f }}", map[string]any{"ref": "s3://a"}, ""},
		{sharednode.TypeFile, true, "{{ t.o }}", nil, sharednode.CodeInvalidInput},
	}
	for _, c := range cases {
		inputs := []sharednode.Input{{Key: "x", Type: c.typ, Required: c.required, Templatable: true}}
		got, err := ResolveInputs(map[string]any{"x": c.tpl}, inputs, scope)
		if c.err != "" {
			wantError(t, err, c.err)
			continue
		}
		v, set := got["x"]
		if err != nil || set != (c.want != nil) || !reflect.DeepEqual(v, c.want) {
			t.Fatalf("%s %s: want %#v, got %#v (set=%v, %v)", c.typ, c.tpl, c.want, v, set, err)
		}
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
	f.Fuzz(func(_ *testing.T, s string) { _, _ = parse(s) })
}
