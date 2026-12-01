// Package template is a spike of the strict {{ nodeId.key }} grammar:
// no expression, no filter, no evaluation of user-supplied code.
package template

import (
	"encoding/json"
	"fmt"
	"math"
	"regexp"
	"strconv"
	"strings"
)

// Error codes shared with the TypeScript port through testdata/cases.json.
const (
	ErrSyntax       = "SYNTAX"
	ErrNotAncestor  = "NOT_AN_ANCESTOR"
	ErrUndeclared   = "UNDECLARED_KEY"
	ErrMissingValue = "MISSING_VALUE"
)

type Error struct{ Code, Detail string }

func (e *Error) Error() string { return e.Code + ": " + e.Detail }

// Ref is one {{ node.key.path }} reference.
type Ref struct {
	Node string
	Path string
}

// Part is either literal text or a reference.
type Part struct {
	Text string
	Ref  *Ref
}

var refRe = regexp.MustCompile(`^\s*([A-Za-z_][A-Za-z0-9_]*)\.([A-Za-z_][A-Za-z0-9_]*(?:\.[A-Za-z_][A-Za-z0-9_]*)*)\s*$`)

// Parse splits a template into parts. Anything between {{ and }} that is not
// exactly node.key is a syntax error, never literal text.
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
			return nil, &Error{ErrSyntax, "unclosed {{"}
		}
		inner := s[i+2 : i+2+j]
		m := refRe.FindStringSubmatch(inner)
		if m == nil {
			return nil, &Error{ErrSyntax, fmt.Sprintf("invalid reference %q", strings.TrimSpace(inner))}
		}
		parts = append(parts, Part{Ref: &Ref{Node: m[1], Path: m[2]}})
		s = s[i+2+j+2:]
	}
}

// Validate is what workflow-service runs at save time.
func Validate(s string, ancestors []string, declared map[string][]string) error {
	parts, err := Parse(s)
	if err != nil {
		return err
	}
	for _, p := range parts {
		if p.Ref == nil {
			continue
		}
		if !contains(ancestors, p.Ref.Node) {
			return &Error{ErrNotAncestor, p.Ref.Node}
		}
		if !contains(declared[p.Ref.Node], p.Ref.Path) {
			return &Error{ErrUndeclared, p.Ref.Node + "." + p.Ref.Path}
		}
	}
	return nil
}

// Resolve is what the Worker runs before calling a node. A field that is a
// single reference keeps its type; otherwise values are substituted as text.
func Resolve(s string, scope map[string]any, required bool) (any, error) {
	parts, err := Parse(s)
	if err != nil {
		return nil, err
	}
	if len(parts) == 1 && parts[0].Ref != nil {
		v, ok := lookup(scope, parts[0].Ref)
		if !ok {
			return missing(parts[0].Ref, required)
		}
		return v, nil
	}
	var b strings.Builder
	for _, p := range parts {
		if p.Ref == nil {
			b.WriteString(p.Text)
			continue
		}
		v, ok := lookup(scope, p.Ref)
		if !ok {
			if _, err := missing(p.Ref, required); err != nil {
				return nil, err
			}
			continue
		}
		b.WriteString(toText(v))
	}
	return b.String(), nil
}

func missing(r *Ref, required bool) (any, error) {
	if required {
		return nil, &Error{ErrMissingValue, r.Node + "." + r.Path}
	}
	return "", nil
}

func lookup(scope map[string]any, r *Ref) (any, bool) {
	var cur any = scope[r.Node]
	for _, k := range strings.Split(r.Path, ".") {
		m, ok := cur.(map[string]any)
		if !ok {
			return nil, false
		}
		if cur, ok = m[k]; !ok {
			return nil, false
		}
	}
	return cur, true
}

func toText(v any) string {
	switch t := v.(type) {
	case string:
		return t
	case float64:
		// Same rule as JavaScript's Number#toString, so every port agrees.
		if a := math.Abs(t); a >= 1e21 || (a != 0 && a < 1e-6) {
			return strconv.FormatFloat(t, 'e', -1, 64)
		}
		return strconv.FormatFloat(t, 'f', -1, 64)
	default:
		b, _ := json.Marshal(t)
		return string(b)
	}
}

func contains(xs []string, x string) bool {
	for _, v := range xs {
		if v == x {
			return true
		}
	}
	return false
}
