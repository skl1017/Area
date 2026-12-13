// Package engine runs one workflow version for one trigger event
// (doc/ARCHITECTURE.md, "Exécution dans le Worker").
package engine

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"maps"
	"runtime/debug"
	"time"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/shared-node/template"
)

const (
	DefaultNodeTimeout = 30 * time.Second
	DefaultRunTimeout  = 5 * time.Minute
)

// Error codes of the engine, on top of those of sharednode.
const (
	CodeInvalidWorkflow = "INVALID_WORKFLOW"
	CodeUnknownNodeType = "UNKNOWN_NODE_TYPE"
	CodeTimeout         = "TIMEOUT"
	CodeNodePanic       = "NODE_PANIC"
	CodeNodeFailed      = "NODE_FAILED"
)

type Status string

const (
	StatusPending   Status = "pending"
	StatusSucceeded Status = "succeeded"
	StatusFailed    Status = "failed"
	StatusSkipped   Status = "skipped"
)

type Run struct {
	ID          string
	UserID      string
	DryRun      bool
	TriggerData map[string]any
}

// RunError says why a run failed; NodeID is empty for a run-level error.
type RunError struct {
	NodeID  string
	Code    string
	Message string
}

func (e *RunError) Error() string { return e.Code + ": " + e.Message }

type Step struct {
	NodeID     string
	Type       string
	Position   int
	Status     Status
	ItemsIn    []map[string]any
	ItemsOut   []map[string]any
	Error      *sharednode.NodeError
	StartedAt  time.Time
	FinishedAt time.Time
}

type Result struct {
	// Status is empty while the run is not over (retryable error).
	Status Status
	Error  *RunError
	// Steps are every node of the version in execution order, trigger first.
	Steps []Step
}

type Engine struct {
	Registry *sharednode.Registry
	// Credentials gives the token of a connection; called only for nodes that
	// require one.
	Credentials func(connectionID, userID string) sharednode.Credentials
	HTTP        sharednode.HTTPClient
	Log         *slog.Logger
	NodeTimeout time.Duration
	RunTimeout  time.Duration
}

var (
	errNodeTimeout = errors.New("node timeout")
	errRunTimeout  = errors.New("run timeout")
)

// scope maps a node id to the item it published in the lineage of one item.
type scope = map[string]any

// Execute runs def. A nil error means the run is over: succeeded, or failed
// on a non-retryable error or the run timeout. Otherwise the job must be
// retried: a node failed with a retryable error, or ctx was cancelled.
func (e *Engine) Execute(ctx context.Context, def Definition, run Run) (Result, error) {
	order, perr := plan(def, e.Registry)
	if perr != nil {
		return Result{Status: StatusFailed, Error: perr}, nil
	}

	now := time.Now()
	res := Result{Status: StatusSucceeded, Steps: make([]Step, len(order))}
	for i, n := range order {
		res.Steps[i] = Step{NodeID: n.ID, Type: n.Type, Position: i, Status: StatusPending}
	}
	res.Steps[0] = Step{NodeID: TriggerID, Type: def.Trigger.Type, Status: StatusSucceeded,
		ItemsOut: []map[string]any{run.TriggerData}, StartedAt: now, FinishedAt: now}

	runCtx, cancel := context.WithTimeoutCause(ctx, e.RunTimeout, errRunTimeout)
	defer cancel()

	inbox := map[string][]scope{order[0].next: {{TriggerID: run.TriggerData}}}
	for i, n := range order[1:] {
		step := &res.Steps[i+1]
		items := inbox[n.ID]
		if res.Status == StatusFailed || len(items) == 0 {
			step.Status = StatusSkipped
			continue
		}

		children, err := e.step(runCtx, n, items, run, step)
		step.FinishedAt = time.Now()
		if err != nil {
			if ctx.Err() != nil {
				return res, context.Cause(ctx)
			}
			step.Status = StatusFailed
			if errors.Is(context.Cause(runCtx), errRunTimeout) {
				step.Error = sharednode.NewError(CodeTimeout, "run exceeded "+e.RunTimeout.String(), false)
				res.Status, res.Error = StatusFailed, &RunError{Code: CodeTimeout, Message: step.Error.Message}
				continue
			}
			step.Error = nodeError(err)
			if step.Error.Retryable {
				res.Status = ""
				return res, step.Error
			}
			res.Status = StatusFailed
			res.Error = &RunError{NodeID: n.ID, Code: step.Error.Code, Message: step.Error.Message}
			continue
		}
		step.Status = StatusSucceeded

		for _, c := range children {
			next := n.next
			if n.branches != nil {
				result, _ := c.published["result"].(bool)
				next = n.branches[fmt.Sprint(result)]
			}
			if next != "" {
				child := maps.Clone(items[c.parent])
				child[n.ID] = c.published
				inbox[next] = append(inbox[next], child)
			}
		}
	}
	return res, nil
}

type child struct {
	parent    int
	published map[string]any
}

func (e *Engine) step(ctx context.Context, n planned, items []scope, run Run, st *Step) ([]child, error) {
	st.StartedAt = time.Now()
	st.ItemsIn = make([]map[string]any, len(items))
	for i, sc := range items {
		in, err := template.ResolveInputs(n.Config, n.runner.Inputs, sc)
		if err != nil {
			return nil, sharednode.NewError(nodeError(err).Code, err.Error(), false)
		}
		st.ItemsIn[i] = in
	}

	ctx, cancel := context.WithTimeoutCause(ctx, e.NodeTimeout, errNodeTimeout)
	defer cancel()
	nc := sharednode.NodeContext{
		RunID:  run.ID,
		NodeID: n.ID,
		UserID: run.UserID,
		HTTP:   e.HTTP,
		Log:    e.Log.With("run_id", run.ID, "node_id", n.ID),
	}
	if n.runner.Meta.Requires != nil && e.Credentials != nil {
		nc.Credentials = e.Credentials(n.ConnectionID, run.UserID)
	}

	var children []child
	if n.runner.Meta.Cardinality == sharednode.CardinalityOne {
		out, err := e.call(ctx, n.runner, nc, st.ItemsIn, run.DryRun)
		if err != nil {
			return nil, err
		}
		for i, o := range out {
			children = append(children, child{i, o})
		}
	} else {
		for i, in := range st.ItemsIn {
			nc.ItemIndex = i
			out, err := e.call(ctx, n.runner, nc, []map[string]any{in}, run.DryRun)
			if err != nil {
				return nil, err
			}
			for _, o := range out {
				children = append(children, child{i, o})
			}
		}
	}
	for _, c := range children {
		st.ItemsOut = append(st.ItemsOut, c.published)
	}
	return children, nil
}

// call returns at the node timeout even if the node ignores its context: the
// node goroutine is then left behind.
func (e *Engine) call(ctx context.Context, x sharednode.Runner, nc sharednode.NodeContext, items []map[string]any, dryRun bool) ([]map[string]any, error) {
	type result struct {
		out []map[string]any
		err error
	}
	done := make(chan result, 1)
	go func() {
		defer func() {
			if p := recover(); p != nil {
				nc.Log.Error("node panicked", "panic", p, "stack", string(debug.Stack()))
				done <- result{err: sharednode.NewError(CodeNodePanic, fmt.Sprint(p), false)}
			}
		}()
		out, err := x.Run(ctx, nc, items, dryRun)
		done <- result{out, err}
	}()

	var r result
	select {
	case r = <-done:
	case <-ctx.Done():
		r.err = ctx.Err()
	}
	if r.err != nil && errors.Is(context.Cause(ctx), errNodeTimeout) {
		return nil, sharednode.NewError(CodeTimeout, "node exceeded "+e.NodeTimeout.String(), true)
	}
	return r.out, r.err
}

func nodeError(err error) *sharednode.NodeError {
	var ne *sharednode.NodeError
	if errors.As(err, &ne) && ne != nil {
		return ne
	}
	return &sharednode.NodeError{Code: CodeNodeFailed, Message: err.Error(), Retryable: sharednode.IsRetryable(err), Err: err}
}
