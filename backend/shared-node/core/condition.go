// Package core holds the built-in nodes, which need no connection.
package core

import (
	"context"
	"fmt"
	"reflect"
	"strconv"
	"strings"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// Condition operators.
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

// ConditionOutput is the verdict; the engine routes the item to the `true` or
// `false` branch from it.
type ConditionOutput struct {
	Result bool `json:"result" area:"label=core.condition.result"`
}

// Condition is the built-in core.condition node.
type Condition struct{}

var _ sharednode.Node[ConditionInput, ConditionOutput] = Condition{}

// NewCondition builds the node; it uses nothing from the context.
func NewCondition(sharednode.NodeContext) sharednode.Node[ConditionInput, ConditionOutput] {
	return Condition{}
}

// Meta describes core.condition.
func (Condition) Meta() sharednode.Meta {
	return sharednode.Meta{
		Type:        "core.condition",
		Service:     "core",
		Kind:        sharednode.KindCondition,
		Version:     1,
		Cardinality: sharednode.CardinalityOne,
	}
}

// Run evaluates every item, in order.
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

// DryRun is Run: evaluating a condition has no effect.
func (c Condition) DryRun(ctx context.Context, items []ConditionInput) ([]ConditionOutput, error) {
	return c.Run(ctx, items)
}

func evaluate(it ConditionInput) (bool, error) {
	switch it.Operator {
	case OpEq:
		return equal(it.Left, it.Right), nil
	case OpNeq:
		return !equal(it.Left, it.Right), nil
	case OpContains:
		return contains(it.Left, it.Right), nil
	case OpGt, OpLt:
		l, lok := number(it.Left)
		r, rok := number(it.Right)
		if !lok || !rok {
			return false, sharednode.NewError(sharednode.CodeInvalidInput,
				fmt.Sprintf("%s compares numbers, got %q and %q", it.Operator, text(it.Left), text(it.Right)), false)
		}
		if it.Operator == OpGt {
			return l > r, nil
		}
		return l < r, nil
	case OpExists:
		return !empty(it.Left), nil
	}
	return false, sharednode.NewError(sharednode.CodeUnsupportedOperator, fmt.Sprintf("operator %q", it.Operator), false)
}

// equal compares as numbers when both sides are numbers, as text otherwise.
func equal(a, b any) bool {
	if x, ok := number(a); ok {
		if y, ok := number(b); ok {
			return x == y
		}
	}
	return text(a) == text(b)
}

// contains tests membership in a list, or a substring in a text.
func contains(haystack, needle any) bool {
	v := reflect.ValueOf(haystack)
	if v.Kind() == reflect.Slice || v.Kind() == reflect.Array {
		for i := range v.Len() {
			if equal(v.Index(i).Interface(), needle) {
				return true
			}
		}
		return false
	}
	return strings.Contains(text(haystack), text(needle))
}

func number(v any) (float64, bool) {
	switch n := v.(type) {
	case float64:
		return n, true
	case float32:
		return float64(n), true
	case int:
		return float64(n), true
	case int64:
		return float64(n), true
	case string:
		f, err := strconv.ParseFloat(strings.TrimSpace(n), 64)
		return f, err == nil
	}
	return 0, false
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
