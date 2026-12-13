package jobs

import (
	"context"
	"log/slog"
)

// LogHandler only records the job: the engine that runs it comes with T056.
func LogHandler(logger *slog.Logger) Handler {
	return func(_ context.Context, job Job) error {
		logger.Info("workflow.run received",
			"run_id", job.Run.RunID,
			"workflow_id", job.Run.WorkflowID,
			"version", job.Run.Version,
			"mode", job.Run.Mode,
			"attempt", job.Envelope.Attempt,
			"redelivered", job.Redelivered,
		)
		return nil
	}
}
