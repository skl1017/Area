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

// RunHandler loads the version of the job and runs it, publishing its run.*
// events. A version that no longer exists ends the run failed, without retry.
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
		if err != nil {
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
