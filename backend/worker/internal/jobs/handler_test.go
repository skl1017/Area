package jobs

import (
	"context"
	"encoding/json"
	"errors"
	"io"
	"log/slog"
	"testing"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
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

func runJob(t *testing.T, versions VersionLoader, exec executor, pub *fakePublisher, attempt int) error {
	t.Helper()
	job, err := Decode([]byte(onAttempt(attempt)))
	if err != nil {
		t.Fatal(err)
	}
	return RunHandler(versions, exec, slog.New(slog.NewTextHandler(io.Discard, nil)))(context.Background(), pub, job)
}

type finished struct {
	Status string `json:"status"`
	Error  *struct {
		NodeID *string `json:"nodeId"`
		Code   string  `json:"code"`
	} `json:"error"`
}

// events gives the types published on area.events and the last run.finished.
func events(t *testing.T, pub *fakePublisher) ([]string, finished) {
	t.Helper()
	var types []string
	var f finished
	for _, s := range pub.all {
		if s.exchange != "area.events" {
			t.Errorf("published on %s", s.exchange)
		}
		types = append(types, s.key)
		if s.key != "run.finished" {
			continue
		}
		env, err := message.Decode(s.msg.Body, "run.finished")
		if err != nil {
			t.Fatal(err)
		}
		if err := json.Unmarshal(env.Data, &f); err != nil {
			t.Fatal(err)
		}
	}
	return types, f
}

func TestRunHandlerRunsTheVersion(t *testing.T) {
	exec := &fakeExecutor{res: engine.Result{Status: engine.StatusFailed, Error: &engine.RunError{NodeID: "n", Code: "BOOM"}}}
	pub := &fakePublisher{}
	if err := runJob(t, fakeVersions{}, exec, pub, 1); err != nil {
		t.Fatalf("a failed run is over: err = %v", err)
	}
	if exec.got.ID != "0193a6f0-7c1e-7a11-9d0e-000000000001" || !exec.got.DryRun || exec.got.UserID == "" || exec.got.Observer == nil {
		t.Errorf("run = %+v", exec.got)
	}
	if exec.got.TriggerData["title"] != "Login broken" {
		t.Errorf("trigger data = %v", exec.got.TriggerData)
	}
	types, f := events(t, pub)
	if len(types) != 1 || f.Status != "failed" || f.Error == nil || f.Error.Code != "BOOM" || *f.Error.NodeID != "n" {
		t.Errorf("events = %v, run.finished = %+v", types, f)
	}
}

func TestRunHandlerSucceeded(t *testing.T) {
	pub := &fakePublisher{}
	if err := runJob(t, fakeVersions{}, &fakeExecutor{res: engine.Result{Status: engine.StatusSucceeded}}, pub, 1); err != nil {
		t.Fatal(err)
	}
	if types, f := events(t, pub); len(types) != 1 || f.Status != "succeeded" || f.Error != nil {
		t.Errorf("events = %v, run.finished = %+v", types, f)
	}
}

func TestRunHandlerMissingVersion(t *testing.T) {
	pub := &fakePublisher{}
	if err := runJob(t, fakeVersions{err: workflows.ErrNotFound}, &fakeExecutor{}, pub, 1); err != nil {
		t.Errorf("missing version: err = %v, want the job acked", err)
	}
	if _, f := events(t, pub); f.Status != "failed" || f.Error == nil || f.Error.Code != CodeWorkflowNotFound || f.Error.NodeID != nil {
		t.Errorf("run.finished = %+v", f)
	}
}

// A run that is not over publishes no run.finished, unless no retry is left.
func TestRunHandlerErrors(t *testing.T) {
	flaky := sharednode.NewError("TIMEOUT", "node exceeded 30s", true)
	failedStep := engine.Result{Steps: []engine.Step{
		{NodeID: "trigger", Status: engine.StatusSucceeded},
		{NodeID: "node_1", Status: engine.StatusFailed, Error: flaky},
	}}
	cases := map[string]struct {
		versions VersionLoader
		exec     *fakeExecutor
		code     string
		node     string
	}{
		"workflow-service down": {fakeVersions{err: errors.New("down")}, &fakeExecutor{}, CodeRetriesExhausted, ""},
		"retryable node":        {fakeVersions{}, &fakeExecutor{res: failedStep, err: flaky}, "TIMEOUT", "node_1"},
	}
	for name, c := range cases {
		t.Run(name, func(t *testing.T) {
			for attempt := 1; attempt <= 3; attempt++ {
				pub := &fakePublisher{}
				if err := runJob(t, c.versions, c.exec, pub, attempt); err == nil {
					t.Fatalf("attempt %d: the job must not be acked", attempt)
				}
				if types, _ := events(t, pub); len(types) != 0 {
					t.Errorf("attempt %d: events = %v, want none before the last attempt", attempt, types)
				}
			}

			pub := &fakePublisher{}
			if err := runJob(t, c.versions, c.exec, pub, 4); err == nil {
				t.Fatal("last attempt: the job must go to q.dead")
			}
			_, f := events(t, pub)
			if f.Status != "failed" || f.Error == nil || f.Error.Code != c.code {
				t.Fatalf("run.finished = %+v", f)
			}
			if node := f.Error.NodeID; (node == nil) != (c.node == "") || (node != nil && *node != c.node) {
				t.Errorf("nodeId = %v, want %q", node, c.node)
			}
		})
	}
}

func TestRunHandlerUnpublishedFinishIsRetried(t *testing.T) {
	pub := &fakePublisher{err: errors.New("broker down")}
	if err := runJob(t, fakeVersions{}, &fakeExecutor{res: engine.Result{Status: engine.StatusSucceeded}}, pub, 1); err == nil {
		t.Error("a run.finished not confirmed must not ack the job")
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
