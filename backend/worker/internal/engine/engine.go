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
	"slices"
	"time"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/shared-node/template"
	"github.com/rayan-ouer/Area/backend/worker/internal/authretry"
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
	// Observer, if set, is told about the run as it goes.
	Observer Observer
}

// Observer is told about a run as it goes (the run.* events of
// doc/api/v0/run.asyncapi.yaml). It gets the context of the job, never the one
// bounded by the run timeout. An error stops the run: Execute returns it, to
// be retried.
type Observer interface {
	// RunStarted gets every step in execution order, trigger first, before
	// any of them runs.
	RunStarted(ctx context.Context, steps []Step) error
	StepStarted(ctx context.Context, s Step) error
	// StepCompleted gets a step that succeeded or failed. A skipped step is
	// never completed.
	StepCompleted(ctx context.Context, s Step) error
}

type noObserver struct{}

func (noObserver) RunStarted(context.Context, []Step) error  { return nil }
func (noObserver) StepStarted(context.Context, Step) error   { return nil }
func (noObserver) StepCompleted(context.Context, Step) error { return nil }

// RunError says why a run failed; NodeID is empty for a run-level error. The
// error a retryable node failure returns is a RunError too, wrapping the
// NodeError.
type RunError struct {
	NodeID  string
	Code    string
	Message string
	Err     error
}

func (e *RunError) Error() string { return e.Code + ": " + e.Message }

func (e *RunError) Unwrap() error { return e.Err }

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

	// secrets are the inputs declared secret by the node.
	secrets []string
	// Reaction: the node acts on a provider, unlike the trigger or a condition.
	Reaction bool
	// acted: at least one call of this reaction returned without error, even
	// if a later item failed.
	acted bool
}

// Masked is the string a secret input shows in the run history.
const Masked = "***"

// MaskedItemsIn is ItemsIn with every secret input replaced by Masked, on a
// copy. Items never resolved (a failure on an earlier item) are left out.
func (s Step) MaskedItemsIn() []map[string]any {
	out := make([]map[string]any, 0, len(s.ItemsIn))
	for _, item := range s.ItemsIn {
		if item == nil {
			continue
		}
		if len(s.secrets) > 0 {
			item = maps.Clone(item)
			for _, k := range s.secrets {
				if _, ok := item[k]; ok {
					item[k] = Masked
				}
			}
		}
		out = append(out, item)
	}
	return out
}

type Result struct {
	// Status is empty while the run is not over (retryable error).
	Status Status
	Error  *RunError
	// Steps are every node of the version in execution order, trigger first.
	Steps []Step
}

// Acted reports whether a reaction succeeded: running the version again would
// repeat its side effect (no checkpoint yet, T132).
func (r Result) Acted() bool {
	for _, s := range r.Steps {
		if s.Reaction && (s.Status == StatusSucceeded || s.acted) {
			return true
		}
	}
	return false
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
// retried: a node failed with a retryable error (a *RunError), the Observer
// failed, or ctx was cancelled. A version that cannot be planned fails before
// the Observer hears of it.
func (e *Engine) Execute(ctx context.Context, def Definition, run Run) (Result, error) {
	order, perr := plan(def, e.Registry)
	if perr != nil {
		return Result{Status: StatusFailed, Error: perr}, nil
	}
	obs := run.Observer
	if obs == nil {
		obs = noObserver{}
	}

	res := Result{Status: StatusSucceeded, Steps: make([]Step, len(order))}
	for i, n := range order {
		res.Steps[i] = Step{NodeID: n.ID, Type: n.Type, Position: i, Status: StatusPending, secrets: secretsOf(n.runner),
			Reaction: n.runner.Meta.Kind == sharednode.KindReaction}
	}
	// The version may leave the trigger id out: it is always TriggerID.
	res.Steps[0].NodeID = TriggerID
	if err := obs.RunStarted(ctx, slices.Clone(res.Steps)); err != nil {
		return Result{Steps: res.Steps}, fmt.Errorf("run started: %w", err)
	}

	trigger := &res.Steps[0]
	trigger.StartedAt = time.Now()
	if err := obs.StepStarted(ctx, *trigger); err != nil {
		return Result{Steps: res.Steps}, fmt.Errorf("step %s started: %w", TriggerID, err)
	}
	trigger.Status, trigger.ItemsOut, trigger.FinishedAt = StatusSucceeded, []map[string]any{run.TriggerData}, time.Now()
	if err := obs.StepCompleted(ctx, *trigger); err != nil {
		return Result{Steps: res.Steps}, fmt.Errorf("step %s completed: %w", TriggerID, err)
	}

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

		step.StartedAt = time.Now()
		if err := obs.StepStarted(ctx, *step); err != nil {
			res.Status = ""
			return res, fmt.Errorf("step %s started: %w", n.ID, err)
		}
		children, err := e.step(runCtx, n, items, run, step)
		step.FinishedAt = time.Now()
		var retry error
		switch {
		case err != nil && ctx.Err() != nil:
			// Lost session: the job is redelivered, nothing is reported.
			res.Status = ""
			return res, context.Cause(ctx)
		case err != nil && errors.Is(context.Cause(runCtx), errRunTimeout):
			step.Status = StatusFailed
			step.Error = sharednode.NewError(CodeTimeout, "run exceeded "+e.RunTimeout.String(), false)
			res.Status, res.Error = StatusFailed, &RunError{Code: CodeTimeout, Message: step.Error.Message}
		case err != nil:
			step.Status = StatusFailed
			step.Error = nodeError(err)
			runErr := &RunError{NodeID: n.ID, Code: step.Error.Code, Message: step.Error.Message, Err: step.Error}
			if step.Error.Retryable {
				res.Status, retry = "", runErr
			} else {
				res.Status, res.Error = StatusFailed, runErr
			}
		default:
			step.Status = StatusSucceeded
		}
		if err := obs.StepCompleted(ctx, *step); err != nil {
			res.Status = ""
			return res, fmt.Errorf("step %s completed: %w", n.ID, err)
		}
		if retry != nil {
			return res, retry
		}
		if step.Status != StatusSucceeded {
			continue
		}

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
		authretry.Bind(&nc, e.Credentials(n.ConnectionID, run.UserID))
	}

	var children []child
	if n.runner.Meta.Cardinality == sharednode.CardinalityOne {
		out, err := e.call(ctx, n.runner, nc, st.ItemsIn, run.DryRun)
		if err != nil {
			return nil, err
		}
		st.acted = true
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
			st.acted = true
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

func secretsOf(r sharednode.Runner) []string {
	var keys []string
	for _, in := range r.Inputs {
		if in.Secret {
			keys = append(keys, in.Key)
		}
	}
	return keys
}

func nodeError(err error) *sharednode.NodeError {
	var ne *sharednode.NodeError
	if errors.As(err, &ne) && ne != nil {
		return ne
	}
	return &sharednode.NodeError{Code: CodeNodeFailed, Message: err.Error(), Retryable: sharednode.IsRetryable(err), Err: err}
}
