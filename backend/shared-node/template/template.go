// Package template reads the {{ nodeId.key }} references of node inputs.
//
// The grammar is strict: between {{ and }} only node.key(.key)* is accepted.
// An expression, a filter or a call is a SYNTAX error, never literal text,
// and nothing is ever evaluated. A resolved value is data: a value that looks
// like a template is not read again.
//
// testdata/cases.json is the shared definition of these rules: workflow-service
// replays its save-time cases (SYNTAX, NOT_AN_ANCESTOR, UNDECLARED_KEY) so that
// what it accepts at save is what the Worker resolves at run time.
package template

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"slices"
	"strconv"
	"strings"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// Error codes, shared with workflow-service through testdata/cases.json. A
// missing value is reported with sharednode.CodeMissingValue. Every error is a
// non-retryable *sharednode.NodeError: retrying does not change a template.
const (
	CodeSyntax      = "SYNTAX"
	CodeNotAncestor = "NOT_AN_ANCESTOR"
	CodeUndeclared  = "UNDECLARED_KEY"
)

// Ref is one {{ node.key.path }} reference.
type Ref struct {
	Node string
	Path string
}

func (r Ref) String() string { return r.Node + "." + r.Path }

// Part is either literal text or a reference.
type Part struct {
	Text string
	Ref  *Ref
}

const ident = `[A-Za-z_][A-Za-z0-9_]*`

var refRe = regexp.MustCompile(`^\s*(` + ident + `)\.(` + ident + `(?:\.` + ident + `)*)\s*$`)

// Parse splits a template into parts. A "}}" outside a tag is text.
func Parse(s string) ([]Part, error) {
	var parts []Part
	for {
		i := strings.Index(s, "{{")
		if i < 0 {
			if s != "" {
				parts = append(parts, Part{Text: s})
			}
			return parts, nil
		}
		if i > 0 {
			parts = append(parts, Part{Text: s[:i]})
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
		parts = append(parts, Part{Ref: &Ref{Node: m[1], Path: m[2]}})
		s = s[i+2+j+2:]
	}
}

// Refs returns the references of a template, in order.
func Refs(s string) ([]Ref, error) {
	parts, err := Parse(s)
	if err != nil {
		return nil, err
	}
	var refs []Ref
	for _, p := range parts {
		if p.Ref != nil {
			refs = append(refs, *p.Ref)
		}
	}
	return refs, nil
}

// Validate is the save-time check: every reference targets an ancestor of the
// node and a key that ancestor declares (declared maps a node id to its
// output keys).
func Validate(s string, ancestors []string, declared map[string][]string) error {
	refs, err := Refs(s)
	if err != nil {
		return err
	}
	for _, r := range refs {
		if !slices.Contains(ancestors, r.Node) {
			return fail(CodeNotAncestor, r.Node)
		}
		if !slices.Contains(declared[r.Node], r.Path) {
			return fail(CodeUndeclared, r.String())
		}
	}
	return nil
}

// Resolve replaces the references of s with values from scope, which maps a
// node id to the item it published. A template that is a single reference
// keeps the type of the value; otherwise values are written as text.
//
// A reference to an absent or null value fails with MISSING_VALUE when the
// input is required, and resolves to an empty string when it is optional.
func Resolve(s string, scope map[string]any, required bool) (any, error) {
	parts, err := Parse(s)
	if err != nil {
		return nil, err
	}
	if len(parts) == 1 && parts[0].Ref != nil {
		v, ok := lookup(scope, *parts[0].Ref)
		if !ok {
			return missing(*parts[0].Ref, required)
		}
		return v, nil
	}
	var b strings.Builder
	for _, p := range parts {
		if p.Ref == nil {
			b.WriteString(p.Text)
			continue
		}
		v, ok := lookup(scope, *p.Ref)
		if !ok {
			if _, err := missing(*p.Ref, required); err != nil {
				return nil, err
			}
			continue
		}
		b.WriteString(toText(v))
	}
	return b.String(), nil
}

// ResolveInputs resolves the configuration of a node before Run. Only the
// string values of templatable inputs are read as templates; every other value
// is copied as is.
func ResolveInputs(config map[string]any, inputs []sharednode.Input, scope map[string]any) (map[string]any, error) {
	out := make(map[string]any, len(config))
	for k, v := range config {
		out[k] = v
	}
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

func missing(r Ref, required bool) (any, error) {
	if required {
		return nil, fail(sharednode.CodeMissingValue, r.String())
	}
	return "", nil
}

// lookup only walks maps: a published item is JSON data, so no method, field
// or prototype is ever reached. A null value counts as absent.
func lookup(scope map[string]any, r Ref) (any, bool) {
	cur, ok := scope[r.Node]
	if !ok {
		return nil, false
	}
	for k := range strings.SplitSeq(r.Path, ".") {
		m, isMap := cur.(map[string]any)
		if !isMap {
			return nil, false
		}
		if cur, ok = m[k]; !ok {
			return nil, false
		}
	}
	return cur, cur != nil
}

func toText(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case json.Number:
		// Written as received, so long ids keep every digit.
		return t.String()
	case float64:
		// Same rule as JavaScript's Number#toString.
		if a := math.Abs(t); a >= 1e21 || (a != 0 && a < 1e-6) {
			return strconv.FormatFloat(t, 'e', -1, 64)
		}
		return strconv.FormatFloat(t, 'f', -1, 64)
	default:
		b, err := json.Marshal(t)
		if err != nil {
			return fmt.Sprint(t)
		}
		return string(b)
	}
}
