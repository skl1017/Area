// Package template resolves the {{ nodeId.key }} references of node inputs.
//
// Only node.key(.key)* is accepted between {{ and }}: anything else is a
// SYNTAX error, and nothing is ever evaluated. testdata/cases.json defines
// these rules and is replayed by workflow-service, which validates at save.
package template

import (
	"encoding/json"
	"fmt"
	"maps"
	"regexp"
	"slices"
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

var refRe = regexp.MustCompile(`^\s*(` + ident + `)\.(` + ident + `(?:\.` + ident + `)*)\s*$`)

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
// published item). A lone reference keeps the type of its value; otherwise
// values are written as text. An absent or null value fails with
// MISSING_VALUE when required, and becomes "" otherwise.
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
// values of templatable inputs are read as templates.
func ResolveInputs(config map[string]any, inputs []sharednode.Input, scope map[string]any) (map[string]any, error) {
	out := maps.Clone(config)
	for _, in := range inputs {
		s, ok := config[in.Key].(string)
		if !ok || !in.Templatable {
			continue
		}
		v, err := Resolve(s, scope, in.Required)
		if err != nil {
			return nil, fmt.Errorf("input %s: %w", in.Key, err)
		}
		out[in.Key] = v
	}
	return out, nil
}

func fail(code, detail string) *sharednode.NodeError {
	return sharednode.NewError(code, detail, false)
}

// lookup only walks maps, so no field or method is ever reached.
func lookup(scope map[string]any, r ref) (any, bool) {
	var cur any = scope
	for k := range strings.SplitSeq(r.String(), ".") {
		m, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		if cur, ok = m[k]; !ok {
			return nil, false
		}
	}
	return cur, cur != nil
}

// toText relies on encoding/json, which writes numbers like JavaScript and
// json.Number as received, so long ids keep every digit.
func toText(v any) string {
	if s, ok := v.(string); ok {
		return s
	}
	b, err := json.Marshal(v)
	if err != nil {
		return fmt.Sprint(v)
	}
	return string(b)
}
