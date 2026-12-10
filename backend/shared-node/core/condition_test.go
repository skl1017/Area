package core

import (
	"context"
	"errors"
	"testing"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

func TestConditionOperators(t *testing.T) {
	cases := []struct {
		name string
		in   ConditionInput
		want bool
	}{
		{"eq text", ConditionInput{"critical", OpEq, "critical"}, true},
		{"eq text differs", ConditionInput{"low", OpEq, "critical"}, false},
		{"eq numbers across types", ConditionInput{float64(3), OpEq, "3.0"}, true},
		{"neq", ConditionInput{"a", OpNeq, "b"}, true},
		{"contains substring", ConditionInput{"Prod is down", OpContains, "down"}, true},
		{"contains in list", ConditionInput{[]any{"bug", "critical"}, OpContains, "critical"}, true},
		{"contains missing from list", ConditionInput{[]any{"bug"}, OpContains, "critical"}, false},
		{"gt", ConditionInput{"10", OpGt, float64(9)}, true},
		{"lt", ConditionInput{float64(1), OpLt, "2"}, true},
		{"exists", ConditionInput{"x", OpExists, nil}, true},
		{"exists on empty value", ConditionInput{"", OpExists, nil}, false},
		{"exists on nil", ConditionInput{nil, OpExists, nil}, false},
		{"exists on empty list", ConditionInput{[]any{}, OpExists, nil}, false},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			out, err := Condition{}.Run(context.Background(), []ConditionInput{c.in})
			if err != nil {
				t.Fatal(err)
			}
			if len(out) != 1 || out[0].Result != c.want {
				t.Fatalf("got %+v, want %v", out, c.want)
			}
		})
	}
}

func TestConditionKeepsOneOutputPerItemInOrder(t *testing.T) {
	items := []ConditionInput{{"a", OpEq, "a"}, {"a", OpEq, "b"}, {"c", OpEq, "c"}}
	out, err := NewCondition(sharednode.NodeContext{}).Run(context.Background(), items)
	if err != nil {
		t.Fatal(err)
	}
	want := []bool{true, false, true}
	if len(out) != len(want) {
		t.Fatalf("got %d outputs, want %d", len(out), len(want))
	}
	for i := range want {
		if out[i].Result != want[i] {
			t.Fatalf("item %d: got %v, want %v", i, out[i].Result, want[i])
		}
	}
}

func TestConditionDryRunIsRun(t *testing.T) {
	items := []ConditionInput{{"a", OpEq, "a"}, {"a", OpEq, "b"}}
	run, err := Condition{}.Run(context.Background(), items)
	if err != nil {
		t.Fatal(err)
	}
	dry, err := Condition{}.DryRun(context.Background(), items)
	if err != nil || len(dry) != len(run) || dry[0] != run[0] || dry[1] != run[1] {
		t.Fatalf("dry run %+v differs from run %+v (%v)", dry, run, err)
	}
}

func TestConditionErrorsAreNotRetryable(t *testing.T) {
	cases := []struct {
		name string
		in   ConditionInput
		code string
	}{
		{"gt on text", ConditionInput{"abc", OpGt, "1"}, sharednode.CodeInvalidInput},
		{"unknown operator", ConditionInput{"a", "matches", "a"}, sharednode.CodeUnsupportedOperator},
	}
	for _, c := range cases {
		t.Run(c.name, func(t *testing.T) {
			_, err := Condition{}.Run(context.Background(), []ConditionInput{c.in})
			var ne *sharednode.NodeError
			if !errors.As(err, &ne) || ne.Code != c.code || ne.Retryable {
				t.Fatalf("want non-retryable %s, got %v", c.code, err)
			}
		})
	}
}

func TestConditionDeclaration(t *testing.T) {
	inputs, err := sharednode.InputsOf[ConditionInput]()
	if err != nil {
		t.Fatal(err)
	}
	if len(inputs) != 3 || inputs[1].Key != "operator" || len(inputs[1].Options) != 6 || !inputs[1].Required {
		t.Fatalf("inputs: %+v", inputs)
	}
	if inputs[0].Required || inputs[0].Type != sharednode.TypeString {
		t.Fatalf("left must be an optional text field: %+v", inputs[0])
	}
	outputs, err := sharednode.OutputsOf[ConditionOutput]()
	if err != nil || len(outputs) != 1 || outputs[0].Type != sharednode.TypeBoolean {
		t.Fatalf("outputs: %+v %v", outputs, err)
	}
	if m := (Condition{}).Meta(); m.Kind != sharednode.KindCondition || m.Requires != nil {
		t.Fatalf("meta: %+v", m)
	}
}
