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

func TestSubscriptionMode(t *testing.T) {
	if domain.SubscriptionMode("github.issue_opened") != domain.ModePoll {
		t.Fatal("polling trigger should use poll mode")
	}
	if domain.SubscriptionMode("webhook.received") != domain.ModeWebhook {
		t.Fatal("webhook.received should use webhook mode")
	}
	if domain.StatusOnActivate("webhook.received") != domain.StatusActive {
		t.Fatal("webhook activation should skip baseline")
	}
	if domain.StatusOnActivate("github.issue_opened") != domain.StatusBaseline {
		t.Fatal("poll activation should start in baseline")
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
