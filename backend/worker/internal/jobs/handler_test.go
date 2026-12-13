package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"testing"

	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
	"github.com/rayan-ouer/Area/backend/worker/internal/workflows"
)

type fakeVersions struct{ err error }

func (f fakeVersions) Version(context.Context, string, int, string) (engine.Definition, error) {
	return engine.Definition{Trigger: engine.NodeDef{Type: "t.event"}}, f.err
}

type fakeExecutor struct {
	got engine.Run
	res engine.Result
	err error
}

func (f *fakeExecutor) Execute(_ context.Context, _ engine.Definition, run engine.Run) (engine.Result, error) {
	f.got = run
	return f.res, f.err
}

func runJob(t *testing.T, versions VersionLoader, exec executor) error {
	t.Helper()
	job, err := Decode([]byte(validJob))
	if err != nil {
		t.Fatal(err)
	}
	return RunHandler(versions, exec, slog.New(slog.NewTextHandler(io.Discard, nil)))(context.Background(), job)
}

func TestRunHandlerRunsTheVersion(t *testing.T) {
	exec := &fakeExecutor{res: engine.Result{Status: engine.StatusFailed, Error: &engine.RunError{NodeID: "n", Code: "BOOM"}}}
	if err := runJob(t, fakeVersions{}, exec); err != nil {
		t.Fatalf("a failed run is over: err = %v", err)
	}
	if exec.got.ID != "0193a6f0-7c1e-7a11-9d0e-000000000001" || !exec.got.DryRun || exec.got.UserID == "" {
		t.Errorf("run = %+v", exec.got)
	}
	if exec.got.TriggerData["title"] != "Login broken" {
		t.Errorf("trigger data = %v", exec.got.TriggerData)
	}
}

func TestRunHandlerErrors(t *testing.T) {
	retry := errors.New("retry me")
	if err := runJob(t, fakeVersions{err: workflows.ErrNotFound}, &fakeExecutor{}); err != nil {
		t.Errorf("missing version: err = %v, want the job acked", err)
	}
	if err := runJob(t, fakeVersions{err: errors.New("down")}, &fakeExecutor{}); err == nil {
		t.Error("an unreachable workflow-service must not ack the job")
	}
	if err := runJob(t, fakeVersions{}, &fakeExecutor{err: retry}); !errors.Is(err, retry) {
		t.Errorf("err = %v, want the engine error", err)
	}
}

func TestTriggerDataKeepsLongNumbers(t *testing.T) {
	exec := &fakeExecutor{}
	job, _ := Decode([]byte(validJob))
	job.Run.TriggerEvent.Data = json.RawMessage(`{"id": 1311864720347271208}`)
	_ = RunHandler(fakeVersions{}, exec, slog.New(slog.NewTextHandler(io.Discard, nil)))(context.Background(), job)
	if exec.got.TriggerData["id"] != json.Number("1311864720347271208") {
		t.Errorf("id = %#v", exec.got.TriggerData["id"])
	}
}
