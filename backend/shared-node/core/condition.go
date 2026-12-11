// Package core holds the built-in nodes, which need no connection.
package core

import (
	"context"
	"encoding/json"
	"fmt"
	"math/big"
	"reflect"
	"regexp"
	"strings"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

const (
	OpEq       = "eq"
	OpNeq      = "neq"
	OpContains = "contains"
	OpGt       = "gt"
	OpLt       = "lt"
	OpExists   = "exists"
)

// ConditionInput is one item to test. Left is optional so that `exists` can
// test a value that resolved to nothing (an empty string).
type ConditionInput struct {
	Left     any    `json:"left" area:"templatable,type=string,label=core.condition.left"`
	Operator string `json:"operator" area:"required,enum=eq|neq|contains|gt|lt|exists,label=core.condition.operator"`
	Right    any    `json:"right" area:"templatable,type=string,label=core.condition.right"`
}

// The engine routes the item to the `true` or `false` branch from Result.
type ConditionOutput struct {
	Result bool `json:"result" area:"label=core.condition.result"`
}

// Service groups the built-in nodes.
var Service = sharednode.Service{ID: "core", Auth: sharednode.AuthNone}

type Condition struct{}

var _ sharednode.Node[ConditionInput, ConditionOutput] = Condition{}

func NewCondition(sharednode.NodeContext) sharednode.Node[ConditionInput, ConditionOutput] {
	return Condition{}
}

func (Condition) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type:        "core.condition",
		Service:     "core",
		Kind:        sharednode.KindCondition,
		Version:     1,
		Cardinality: sharednode.CardinalityOne,
	}
}

func (Condition) Run(_ context.Context, items []ConditionInput) ([]ConditionOutput, error) {
	out := make([]ConditionOutput, len(items))
	for i, it := range items {
		result, err := evaluate(it)
		if err != nil {
			return nil, err
		}
		out[i].Result = result
	}
	return out, nil
}

func (c Condition) DryRun(ctx context.Context, items []ConditionInput) ([]ConditionOutput, error) {
	return c.Run(ctx, items)
}

func evaluate(it ConditionInput) (bool, error) {
	switch it.Operator {
	case "":
		return false, sharednode.NewError(sharednode.CodeMissingValue, "operator is required", false)
	case OpEq:
		return equal(it.Left, it.Right), nil
	case OpNeq:
		return !equal(it.Left, it.Right), nil
	case OpContains:
		return contains(it.Left, it.Right), nil
	case OpGt, OpLt:
		// An absent value (an optional input resolves to "") is not comparable:
		// the item takes the false branch instead of failing the run.
		if empty(it.Left) || empty(it.Right) {
			return false, nil
		}
		l, lok := number(it.Left)
		r, rok := number(it.Right)
		if !lok || !rok {
			return false, sharednode.NewError(sharednode.CodeInvalidInput,
				fmt.Sprintf("%s compares numbers, got %q and %q", it.Operator, text(it.Left), text(it.Right)), false)
		}
		if it.Operator == OpGt {
			return l.Cmp(r) > 0, nil
		}
		return l.Cmp(r) < 0, nil
	case OpExists:
		return !empty(it.Left), nil
	}
	return false, sharednode.NewError(sharednode.CodeUnsupportedOperator, fmt.Sprintf("operator %q", it.Operator), false)
}

// equal compares as numbers when both sides are numbers, as text otherwise.
// Numbers are compared exactly, so long IDs such as snowflakes stay distinct.
func equal(a, b any) bool {
	if x, ok := number(a); ok {
		if y, ok := number(b); ok {
			return x.Cmp(y) == 0
		}
	}
	return text(a) == text(b)
}

// contains tests membership in a list, a key in an object, and a substring
// in anything else.
func contains(haystack, needle any) bool {
	v := reflect.ValueOf(haystack)
	switch v.Kind() {
	case reflect.Slice, reflect.Array:
		for i := range v.Len() {
			if equal(v.Index(i).Interface(), needle) {
				return true
			}
		}
		return false
	case reflect.Map:
		for _, k := range v.MapKeys() {
			if equal(k.Interface(), needle) {
				return true
			}
		}
		return false
	}
	return strings.Contains(text(haystack), text(needle))
}

// decimal is the only text read as a number: no exponent, no leading zero,
// no NaN or Inf, so "007", "1e3" and "Inf" stay text.
var decimal = regexp.MustCompile(`^-?(0|[1-9][0-9]*)(\.[0-9]+)?$`)

func number(v any) (*big.Rat, bool) {
	switch n := v.(type) {
	case float64:
		r := new(big.Rat).SetFloat64(n)
		return r, r != nil
	case float32:
		r := new(big.Rat).SetFloat64(float64(n))
		return r, r != nil
	case int:
		return new(big.Rat).SetInt64(int64(n)), true
	case int64:
		return new(big.Rat).SetInt64(n), true
	case json.Number:
		return new(big.Rat).SetString(n.String())
	case string:
		s := strings.TrimSpace(n)
		if !decimal.MatchString(s) {
			return nil, false
		}
		return new(big.Rat).SetString(s)
	}
	return nil, false
}

func text(v any) string {
	if v == nil {
		return ""
	}
	if s, ok := v.(string); ok {
		return s
	}
	return fmt.Sprint(v)
}

func empty(v any) bool {
	if v == nil {
		return true
	}
	rv := reflect.ValueOf(v)
	switch rv.Kind() {
	case reflect.String, reflect.Slice, reflect.Array, reflect.Map:
		return rv.Len() == 0
	}
	return false
}
