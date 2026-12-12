package domain_test

import (
	"encoding/json"
	"errors"
	"testing"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

func TestNewActivation(t *testing.T) {
	wf := uuid.Must(uuid.NewV7())
	user := uuid.Must(uuid.NewV7())
	trigger, _ := json.Marshal(map[string]any{
		"type":            "github.issue_opened",
		"config":          map[string]any{"repo": "acme/api"},
		"pollIntervalSec": 120,
	})

	act, err := domain.NewActivation(messaging.WorkflowLifecycleData{
		WorkflowID: wf.String(),
		Version:    2,
		UserID:     user.String(),
		Trigger:    trigger,
	}, 60)
	if err != nil {
		t.Fatal(err)
	}
	if act.IntervalSec != 120 || act.TriggerType != "github.issue_opened" || act.WorkflowID != wf {
		t.Fatalf("activation: %+v", act)
	}
}

func TestNewActivationMissingType(t *testing.T) {
	wf := uuid.Must(uuid.NewV7())
	user := uuid.Must(uuid.NewV7())
	trigger, _ := json.Marshal(map[string]any{"config": map[string]any{}})

	_, err := domain.NewActivation(messaging.WorkflowLifecycleData{
		WorkflowID: wf.String(),
		Version:    1,
		UserID:     user.String(),
		Trigger:    trigger,
	}, 60)
	if err == nil || !errors.Is(err, domain.ErrInvalidInput) {
		t.Fatalf("want invalid input, got %v", err)
	}
}

func TestEventKeys(t *testing.T) {
	keys := domain.EventKeys([]messaging.TriggerPolledEvent{
		{Key: "a"},
		{Key: ""},
		{Key: "b"},
	})
	if len(keys) != 2 || keys[0] != "a" || keys[1] != "b" {
		t.Fatalf("keys: %v", keys)
	}
}
