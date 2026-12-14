package jobs

import (
	"bytes"
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"

	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
	"github.com/rayan-ouer/Area/backend/worker/internal/runevents"
	"github.com/rayan-ouer/Area/backend/worker/internal/workflows"
)

// VersionLoader gives the definition of a workflow version.
type VersionLoader interface {
	Version(ctx context.Context, workflowID string, version int, userID string) (engine.Definition, error)
}

type executor interface {
	Execute(ctx context.Context, def engine.Definition, run engine.Run) (engine.Result, error)
}

// errActed wraps a failure that came after a reaction succeeded in this
// delivery. Until the checkpoint of T132 (#212) skips the nodes that already
// succeeded, running the job again would repeat that side effect (a second
// issue, a second message): the job is not retried.
type errActed struct{ error }

func (e *errActed) Unwrap() error { return e.error }

// errRunOver wraps a failure to publish the run.finished of a run that is
// over: the run must not be reported failed for it.
type errRunOver struct{ error }

func (e *errRunOver) Unwrap() error { return e.error }

// RunHandler loads the version of the job and runs it, publishing its run.*
// events. A version that no longer exists ends the run failed, without retry.
// An error after a live reaction succeeded is an *errActed.
func RunHandler(versions VersionLoader, exec executor, logger *slog.Logger) Handler {
	return func(ctx context.Context, pub publisher, job Job) error {
		r := job.Run
		log := logger.With("run_id", r.RunID, "workflow_id", r.WorkflowID, "version", r.Version, "mode", r.Mode)
		events := job.Events(pub)
		def, err := versions.Version(ctx, r.WorkflowID, r.Version, r.UserID)
		if errors.Is(err, workflows.ErrNotFound) {
			log.Error("run failed: workflow version not found")
			runErr := &engine.RunError{Code: runevents.CodeVersionNotFound,
				Message: fmt.Sprintf("workflow %s has no version %d", r.WorkflowID, r.Version)}
			if err := events.Finished(ctx, engine.StatusFailed, runErr); err != nil {
				return fmt.Errorf("publish run.finished: %w", err)
			}
			return nil
		}
		if err != nil {
			return fmt.Errorf("load workflow version: %w", err)
		}

		var data map[string]any
		d := json.NewDecoder(bytes.NewReader(r.TriggerEvent.Data))
		d.UseNumber()
		if err := d.Decode(&data); err != nil {
			return fmt.Errorf("decode trigger data: %w", err)
		}

		res, err := exec.Execute(ctx, def, engine.Run{ID: r.RunID, UserID: r.UserID, DryRun: r.Mode == "test",
			TriggerData: data, Observer: events})
		steps := make(map[string]engine.Status, len(res.Steps))
		for _, s := range res.Steps {
			steps[s.NodeID] = s.Status
		}
		attrs := []any{"status", res.Status, "steps", steps, "attempt", job.Envelope.Attempt}
		if res.Error != nil {
			attrs = append(attrs, "error", res.Error.Error(), "node_id", res.Error.NodeID)
		}
		// A test run calls DryRun: it has no side effect to repeat.
		acted := r.Mode != "test" && res.Acted()
		if err != nil {
			log.Warn("run interrupted", append(attrs, "cause", err)...)
			if acted {
				return &errActed{err}
			}
			return err
		}
		if err := events.Finished(ctx, res.Status, res.Error); err != nil {
			var over error = &errRunOver{fmt.Errorf("publish run.finished: %w", err)}
			if acted {
				over = &errActed{over}
			}
			return over
		}
		log.Info("run finished", attrs...)
		return nil
	}
}
