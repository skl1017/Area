// Package template resolves the {{ nodeId.key }} references of node inputs.
//
// Only node.key(.key|[index])* is accepted between {{ and }}: anything else is a
// SYNTAX error, and nothing is ever evaluated. "{{" is therefore reserved in
// templatable inputs: it has no escape. testdata/cases.json defines these
// rules; workflow-service, which validates at save, must replay it too.
package template

import (
	"bytes"
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"slices"
	"strconv"
	"strings"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// Every error is a non-retryable *sharednode.NodeError; a missing value uses
// sharednode.CodeMissingValue.
const (
	CodeSyntax      = "SYNTAX"
	CodeNotAncestor = "NOT_AN_ANCESTOR"
	CodeUndeclared  = "UNDECLARED_KEY"
)

type ref struct{ node, path string }

func (r ref) String() string { return r.node + "." + r.path }

// part is either literal text or a reference.
type part struct {
	text string
	ref  *ref
}

const ident = `[A-Za-z_][A-Za-z0-9_]*`
const index = `(?:0|[1-9][0-9]*)`
const pathTail = `(?:\.(?:` + ident + `)|\[` + index + `\])`

// space is spelled out rather than \s, whose meaning differs between regexp
// engines (JavaScript also matches Unicode spaces such as U+00A0).
const space = `[ \t\r\n]*`

var refRe = regexp.MustCompile(`^` + space + `(` + ident + `)\.(` + ident + pathTail + `*)` + space + `$`)

func parse(s string) ([]part, error) {
	var parts []part
	for {
		i := strings.Index(s, "{{")
		if i < 0 {
			if s != "" {
				parts = append(parts, part{text: s})
			}
			return parts, nil
		}
		if i > 0 {
			parts = append(parts, part{text: s[:i]})
		}
		j := strings.Index(s[i+2:], "}}")
		if j < 0 {
			return nil, fail(CodeSyntax, "unclosed {{")
		}
		inner := s[i+2 : i+2+j]
		m := refRe.FindStringSubmatch(inner)
		if m == nil {
			return nil, fail(CodeSyntax, fmt.Sprintf("invalid reference %q", strings.TrimSpace(inner)))
		}
		parts = append(parts, part{ref: &ref{node: m[1], path: m[2]}})
		s = s[i+2+j+2:]
	}
}

// Validate checks that every reference targets an ancestor and a key it
// declares (declared maps a node id to its output keys).
func Validate(s string, ancestors []string, declared map[string][]string) error {
	parts, err := parse(s)
	if err != nil {
		return err
	}
	for _, p := range parts {
		switch {
		case p.ref == nil:
		case !slices.Contains(ancestors, p.ref.node):
			return fail(CodeNotAncestor, p.ref.node)
		case !slices.Contains(declared[p.ref.node], p.ref.path):
			return fail(CodeUndeclared, p.ref.String())
		}
	}
	return nil
}

// Resolve replaces the references of s with values from scope (node id ->
// published item). A lone reference keeps the type of its value, as JSON
// would decode it, in a copy the caller may modify; otherwise values are
// written as text. An absent or null value fails with MISSING_VALUE when
// required, and becomes "" otherwise.
func Resolve(s string, scope map[string]any, required bool) (any, error) {
	parts, err := parse(s)
	if err != nil {
		return nil, err
	}
	var b strings.Builder
	for _, p := range parts {
		if p.ref == nil {
			b.WriteString(p.text)
			continue
		}
		v, ok := lookup(scope, *p.ref)
		if !ok {
			if required {
				return nil, fail(sharednode.CodeMissingValue, p.ref.String())
			}
			v = ""
		}
		if len(parts) == 1 {
			return v, nil
		}
		b.WriteString(toText(v))
	}
	return b.String(), nil
}

// ResolveInputs resolves a node configuration before Run: only the string
// values of templatable inputs are read as templates. Each resolved value is
// then fitted to the type of its input (see fit), so a value that cannot be
// decoded fails here with INVALID_INPUT instead of in the node.
func ResolveInputs(config map[string]any, inputs []sharednode.Input, scope map[string]any) (map[string]any, error) {
	out := maps.Clone(config)
	for _, in := range inputs {
		s, ok := config[in.Key].(string)
		if !ok || !in.Templatable {
			continue
		}
		v, err := Resolve(s, scope, in.Required)
		if err == nil {
			v, err = fit(v, in)
		}
		if err != nil {
			return nil, fmt.Errorf("input %s: %w", in.Key, err)
		}
		if v == nil {
			delete(out, in.Key)
		} else {
			out[in.Key] = v
		}
	}
	return out, nil
}

// fit converts a resolved value to the type of its input. Text types take
// any value, written as text; number and boolean also take their text form.
// An empty string leaves an optional non-text input unset (nil). An unknown
// type is passed as is.
func fit(v any, in sharednode.Input) (any, error) {
	s, isText := v.(string)
	switch in.Type {
	case sharednode.TypeString, sharednode.TypeURL, sharednode.TypeEmail, sharednode.TypeDatetime:
		return toText(v), nil
	case sharednode.TypeObject, sharednode.TypeArray, sharednode.TypeFile,
		sharednode.TypeNumber, sharednode.TypeBoolean:
	default:
		return v, nil
	}
	if isText && s == "" && !in.Required {
		return nil, nil
	}
	ok := false
	switch in.Type {
	case sharednode.TypeNumber:
		switch v.(type) {
		case float64, json.Number:
			ok = true
		case string:
			if _, err := strconv.ParseFloat(strings.TrimSpace(s), 64); err == nil {
				return json.Number(strings.TrimSpace(s)), nil
			}
		}
	case sharednode.TypeBoolean:
		if isText && (s == "true" || s == "false") {
			return s == "true", nil
		}
		_, ok = v.(bool)
	case sharednode.TypeArray:
		_, ok = v.([]any)
	case sharednode.TypeObject:
		_, ok = v.(map[string]any)
	case sharednode.TypeFile:
		m, isMap := v.(map[string]any)
		_, hasRef := m["ref"].(string)
		ok = isMap && hasRef
	}
	if !ok {
		return nil, fail(sharednode.CodeInvalidInput, fmt.Sprintf("expected %s, got %s", in.Type, kindOf(v)))
	}
	return v, nil
}

func kindOf(v any) string {
	switch v.(type) {
	case string:
		return "text"
	case float64, json.Number:
		return "number"
	case bool:
		return "boolean"
	case []any:
		return "array"
	case map[string]any:
		return "object"
	}
	return fmt.Sprintf("%T", v)
}

func fail(code, detail string) *sharednode.NodeError {
	return sharednode.NewError(code, detail, false)
}

// lookup walks the JSON form of the scope: a struct or a typed map is read
// through its JSON keys, never through Go fields or methods. The value is
// returned as a copy; a typed nil counts as absent, like null.
func lookup(scope map[string]any, r ref) (any, bool) {
	var cur any = scope
	for _, s := range pathSteps(r.String()) {
		var ok bool
		if s.index {
			cur, ok = indexStep(cur, s.n)
		} else {
			cur, ok = keyStep(cur, s.key)
		}
		if !ok {
			return nil, false
		}
	}
	cur = canon(cur)
	return cur, cur != nil
}

type pathStep struct {
	key   string
	n     int
	index bool
}

// pathSteps splits a validated reference into keys and bracket indices.
// "trigger.fields[0].value" becomes trigger, fields, [0], value.
func pathSteps(path string) []pathStep {
	var steps []pathStep
	for i := 0; i < len(path); {
		switch path[i] {
		case '.':
			i++
		case '[':
			j := strings.IndexByte(path[i:], ']')
			n, _ := strconv.Atoi(path[i+1 : i+j])
			steps = append(steps, pathStep{n: n, index: true})
			i += j + 1
		default:
			j := i
			for j < len(path) && path[j] != '.' && path[j] != '[' {
				j++
			}
			steps = append(steps, pathStep{key: path[i:j]})
			i = j
		}
	}
	return steps
}

func keyStep(cur any, k string) (any, bool) {
	if m, ok := cur.(map[string]any); ok {
		v, found := m[k]
		return v, found
	}
	if m, ok := canon(cur).(map[string]any); ok {
		v, found := m[k]
		return v, found
	}
	return nil, false
}

func indexStep(cur any, n int) (any, bool) {
	if a, ok := cur.([]any); ok {
		return indexOf(a, n)
	}
	if a, ok := canon(cur).([]any); ok {
		return indexOf(a, n)
	}
	return nil, false
}

func indexOf(a []any, n int) (any, bool) {
	if n < 0 || n >= len(a) {
		return nil, false
	}
	return a[n], true
}

// canon returns a deep copy of v made only of the values JSON decodes to
// (nil, bool, float64 or json.Number, string, []any, map[string]any). Any
// other value goes through encoding/json, numbers as json.Number so long ids
// keep every digit; a value JSON cannot encode becomes nil.
func canon(v any) any {
	switch x := v.(type) {
	case nil, bool, float64, json.Number, string:
		return x
	case map[string]any:
		out := make(map[string]any, len(x))
		for k, e := range x {
			out[k] = canon(e)
		}
		return out
	case []any:
		out := make([]any, len(x))
		for i, e := range x {
			out[i] = canon(e)
		}
		return out
	}
	b, err := json.Marshal(v)
	if err != nil {
		return nil
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	var out any
	if d.Decode(&out) != nil {
		return nil
	}
	return out
}

// toText relies on encoding/json, which writes numbers like JavaScript and
// json.Number as received. HTML escaping is off: "<", ">" and "&" are kept,
// as JSON.stringify does.
func toText(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	var b bytes.Buffer
	enc := json.NewEncoder(&b)
	enc.SetEscapeHTML(false)
	if err := enc.Encode(v); err != nil {
		return fmt.Sprint(v)
	}
	return strings.TrimSuffix(b.String(), "\n")
}
