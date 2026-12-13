package engine

import (
	"fmt"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

// TriggerID is the id of the trigger in every workflow.
const TriggerID = "trigger"

// Definition is an immutable workflow version (WorkflowInput in
// doc/api/v0/workflow.openapi.yaml, without its name).
type Definition struct {
	Trigger NodeDef   `json:"trigger"`
	Nodes   []NodeDef `json:"nodes"`
	Edges   []Edge    `json:"edges"`
}

type NodeDef struct {
	ID           string         `json:"id"`
	Type         string         `json:"type"`
	ConnectionID string         `json:"connectionId"`
	Config       map[string]any `json:"config"`
}

type Edge struct {
	From   string `json:"from"`
	To     string `json:"to"`
	Branch string `json:"branch,omitempty"`
}

// planned is a node in execution order, with where its items go next.
type planned struct {
	NodeDef
	runner sharednode.Runner
	next   string
	// branches, for the condition: "true" and "false" to their target.
	branches map[string]string
}

// plan orders the nodes depth first from the trigger, the true branch before
// the false one. The version was validated at save; plan only refuses what it
// cannot run.
func plan(def Definition, registry *sharednode.Registry) ([]planned, *RunError) {
	invalid := func(format string, args ...any) *RunError {
		return &RunError{Code: CodeInvalidWorkflow, Message: fmt.Sprintf(format, args...)}
	}
	byID := map[string]*planned{TriggerID: {NodeDef: def.Trigger}}
	for _, n := range def.Nodes {
		if _, dup := byID[n.ID]; dup {
			return nil, invalid("node %q declared twice", n.ID)
		}
		runner, ok := registry.Lookup(n.Type)
		if !ok {
			return nil, &RunError{NodeID: n.ID, Code: CodeUnknownNodeType, Message: n.Type}
		}
		byID[n.ID] = &planned{NodeDef: n, runner: runner}
	}

	hasParent := map[string]bool{}
	for _, e := range def.Edges {
		from, to := byID[e.From], byID[e.To]
		switch {
		case from == nil || to == nil || e.To == TriggerID:
			return nil, invalid("edge %s -> %s", e.From, e.To)
		case hasParent[e.To]:
			return nil, invalid("node %q has two parents", e.To)
		}
		hasParent[e.To] = true
		if from.runner.Meta.Kind != sharednode.KindCondition {
			if e.Branch != "" || from.next != "" {
				return nil, invalid("node %q: one successor, no branch", e.From)
			}
			from.next = e.To
			continue
		}
		if from.branches == nil {
			from.branches = map[string]string{}
		}
		if (e.Branch != "true" && e.Branch != "false") || from.branches[e.Branch] != "" {
			return nil, invalid("condition %q: branch %q", e.From, e.Branch)
		}
		from.branches[e.Branch] = e.To
	}

	var order []planned
	var visit func(id string)
	visit = func(id string) {
		if id == "" {
			return
		}
		n := byID[id]
		order = append(order, *n)
		visit(n.next)
		visit(n.branches["true"])
		visit(n.branches["false"])
	}
	visit(TriggerID)
	if len(order) != len(byID) {
		return nil, invalid("%d nodes cannot be reached from the trigger", len(byID)-len(order))
	}
	return order, nil
}
