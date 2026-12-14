package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"slices"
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
	return runJobWith(t, versions, exec, &fakePublisher{})
}

func runJobWith(t *testing.T, versions VersionLoader, exec executor, pub *fakePublisher) error {
	t.Helper()
	job, err := Decode([]byte(validJob))
	if err != nil {
		t.Fatal(err)
	}
	return RunHandler(versions, exec, slog.New(slog.NewTextHandler(io.Discard, nil)))(context.Background(), pub, job)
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
	if exec.got.Observer == nil {
		t.Error("the run has no observer: no run.step.* event would be published")
	}
}

// A run that is over is reported with run.finished before the job is acked.
func TestRunHandlerPublishesRunFinished(t *testing.T) {
	exec := &fakeExecutor{res: engine.Result{Status: engine.StatusSucceeded}}
	pub := &fakePublisher{}
	if err := runJobWith(t, fakeVersions{}, exec, pub); err != nil {
		t.Fatal(err)
	}
	if want := []string{"area.events/run.finished"}; !slices.Equal(pub.keys(), want) {
		t.Fatalf("published %v, want %v", pub.keys(), want)
	}
	_, data := decodeEvent(t, pub.msg.Body)
	if data["status"] != "succeeded" || data["error"] != nil || data["runId"] != "0193a6f0-7c1e-7a11-9d0e-000000000001" ||
		data["workflowVersion"] != float64(3) || data["mode"] != "test" {
		t.Errorf("run.finished data = %v", data)
	}
}

func TestRunHandlerVersionNotFound(t *testing.T) {
	pub := &fakePublisher{}
	if err := runJobWith(t, fakeVersions{err: workflows.ErrNotFound}, &fakeExecutor{}, pub); err != nil {
		t.Fatalf("err = %v, want the job acked", err)
	}
	_, data := decodeEvent(t, pub.msg.Body)
	errObj, _ := data["error"].(map[string]any)
	if pub.key != "run.finished" || data["status"] != "failed" || errObj["code"] != "VERSION_NOT_FOUND" || errObj["nodeId"] != nil {
		t.Errorf("published %s: %v", pub.key, data)
	}
}

// A run.finished that is not confirmed is retried: the run must not stay
// running forever.
func TestRunHandlerUnconfirmedRunFinished(t *testing.T) {
	pub := &fakePublisher{err: errors.New("nacked")}
	exec := &fakeExecutor{res: engine.Result{Status: engine.StatusSucceeded}}
	if err := runJobWith(t, fakeVersions{}, exec, pub); err == nil {
		t.Error("an unconfirmed run.finished acked the job")
	}
	if err := runJobWith(t, fakeVersions{err: workflows.ErrNotFound}, exec, pub); err == nil {
		t.Error("an unconfirmed run.finished acked the job of a missing version")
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
	pub := &fakePublisher{}
	if err := runJobWith(t, fakeVersions{}, &fakeExecutor{err: retry}, pub); !errors.Is(err, retry) {
		t.Errorf("err = %v, want the engine error", err)
	}
	if pub.published {
		t.Errorf("published %v: a run to retry is not finished", pub.keys())
	}
}

func TestTriggerDataKeepsLongNumbers(t *testing.T) {
	exec := &fakeExecutor{}
	job, _ := Decode([]byte(validJob))
	job.Run.TriggerEvent.Data = json.RawMessage(`{"id": 1311864720347271208}`)
	_ = RunHandler(fakeVersions{}, exec, slog.New(slog.NewTextHandler(io.Discard, nil)))(context.Background(), &fakePublisher{}, job)
	if exec.got.TriggerData["id"] != json.Number("1311864720347271208") {
		t.Errorf("id = %#v", exec.got.TriggerData["id"])
	}
}
