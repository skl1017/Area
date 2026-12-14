package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"

	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
	"github.com/rayan-ouer/Area/backend/worker/internal/runevents"
	"github.com/rayan-ouer/Area/backend/worker/internal/workflows"
)

// Run-level error codes of run.finished, on top of those of the engine.
const (
	CodeWorkflowNotFound = "WORKFLOW_NOT_FOUND"
	CodeRetriesExhausted = "RETRIES_EXHAUSTED"
)

// VersionLoader gives the definition of a workflow version.
type VersionLoader interface {
	Version(ctx context.Context, workflowID string, version int, userID string) (engine.Definition, error)
}

type executor interface {
	Execute(ctx context.Context, def engine.Definition, run engine.Run) (engine.Result, error)
}

// RunHandler loads the version of the job, runs it and publishes its run.*
// events. A version that no longer exists is not retried. When the last
// attempt fails, the run is published as failed before the job goes to q.dead.
func RunHandler(versions VersionLoader, exec executor, logger *slog.Logger) Handler {
	return func(ctx context.Context, pub Publisher, job Job) error {
		r := job.Run
		log := logger.With("run_id", r.RunID, "workflow_id", r.WorkflowID, "version", r.Version, "mode", r.Mode,
			"attempt", job.Envelope.Attempt)
		events := runevents.New(pub, runevents.Run{
			RunID:           r.RunID,
			WorkflowID:      r.WorkflowID,
			Version:         r.Version,
			UserID:          r.UserID,
			Mode:            r.Mode,
			TriggerEventKey: r.TriggerEvent.Key,
		}, job.Envelope.Attempt)

		res, err := execute(ctx, versions, exec, events, job)
		attrs := []any{"status", res.Status, "steps", statuses(res)}
		if res.Error != nil {
			attrs = append(attrs, "error", res.Error.Error(), "node_id", res.Error.NodeID)
		}
		if err != nil {
			if _, retried := broker.RetryQueue(job.Envelope.Attempt); !retried && ctx.Err() == nil {
				if perr := events.Finished(ctx, engine.StatusFailed, lastError(res, err)); perr != nil {
					log.Error("publish run.finished failed", "error", perr)
				}
			}
			log.Warn("run interrupted", append(attrs, "cause", err)...)
			return err
		}
		if err := events.Finished(ctx, res.Status, res.Error); err != nil {
			return fmt.Errorf("publish run.finished: %w", err)
		}
		log.Info("run finished", attrs...)
		return nil
	}
}

func execute(ctx context.Context, versions VersionLoader, exec executor, obs engine.Observer, job Job) (engine.Result, error) {
	r := job.Run
	def, err := versions.Version(ctx, r.WorkflowID, r.Version, r.UserID)
	if errors.Is(err, workflows.ErrNotFound) {
		return engine.Result{Status: engine.StatusFailed, Error: &engine.RunError{
			Code:    CodeWorkflowNotFound,
			Message: fmt.Sprintf("workflow %s version %d not found", r.WorkflowID, r.Version),
		}}, nil
	}
	if err != nil {
		return engine.Result{}, fmt.Errorf("load workflow version: %w", err)
	}

	var data map[string]any
	d := json.NewDecoder(bytes.NewReader(r.TriggerEvent.Data))
	d.UseNumber()
	if err := d.Decode(&data); err != nil {
		return engine.Result{}, fmt.Errorf("decode trigger data: %w", err)
	}
	return exec.Execute(ctx, def, engine.Run{
		ID:          r.RunID,
		UserID:      r.UserID,
		DryRun:      r.Mode == "test",
		TriggerData: data,
		Observer:    obs,
	})
}

// lastError is why a run that is not over failed for good: its failed node,
// or the error of the job itself.
func lastError(res engine.Result, err error) *engine.RunError {
	for _, s := range res.Steps {
		if s.Status == engine.StatusFailed && s.Error != nil {
			return &engine.RunError{NodeID: s.NodeID, Code: s.Error.Code, Message: s.Error.Message}
		}
	}
	return &engine.RunError{Code: CodeRetriesExhausted, Message: err.Error()}
}

func statuses(res engine.Result) map[string]engine.Status {
	steps := make(map[string]engine.Status, len(res.Steps))
	for _, s := range res.Steps {
		steps[s.NodeID] = s.Status
	}
	return steps
}
