package repository_test

import (
	"context"
	"encoding/json"
	"testing"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/hooktest"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
)

func TestLifecycleAndBaseline(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	repo := repository.NewSubscriptionRepository(pool)
	tx := repository.NewTransactor(pool)

	wfID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	trigger, _ := json.Marshal(map[string]any{
		"type":   "github.issue_opened",
		"config": map[string]any{"repo": "acme/api"},
	})

	data := messaging.WorkflowLifecycleData{
		WorkflowID: wfID.String(),
		Version:    1,
		UserID:     userID.String(),
		Trigger:    trigger,
	}
	act, err := domain.NewActivation(data, 60)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, act)
	}); err != nil {
		t.Fatal(err)
	}

	var status string
	var subID int64
	if err := pool.QueryRow(ctx,
		`SELECT id, status FROM trigger_subscriptions WHERE workflow_id = $1`, wfID,
	).Scan(&subID, &status); err != nil {
		t.Fatal(err)
	}
	if status != "baseline" {
		t.Fatalf("status: got %q, want baseline", status)
	}

	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.CompleteBaseline(ctx, subID, "42", []string{"40:opened", "41:opened", "42:opened"})
	}); err != nil {
		t.Fatal(err)
	}

	if err := pool.QueryRow(ctx, `SELECT status FROM trigger_subscriptions WHERE id = $1`, subID).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "active" {
		t.Fatalf("status after baseline: got %q", status)
	}

	var seen int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM seen_events WHERE subscription_id = $1`, subID).Scan(&seen); err != nil {
		t.Fatal(err)
	}
	if seen != 3 {
		t.Fatalf("seen_events: got %d, want 3", seen)
	}

	var runs int
	if err := pool.QueryRow(ctx,
		`SELECT count(*) FROM outbox WHERE routing_key = $1`, messaging.RKWorkflowRun,
	).Scan(&runs); err != nil {
		t.Fatal(err)
	}
	if runs != 0 {
		t.Fatalf("workflow.run outbox rows: got %d", runs)
	}

	data.Version = 2
	act, err = domain.NewActivation(data, 60)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, act)
	}); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT status FROM trigger_subscriptions WHERE workflow_id = $1`, wfID).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "baseline" {
		t.Fatalf("reactivation status: got %q", status)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM seen_events WHERE subscription_id = $1`, subID).Scan(&seen); err != nil {
		t.Fatal(err)
	}
	if seen != 0 {
		t.Fatalf("seen_events after reactivation: got %d", seen)
	}

	if err := repo.DeleteByWorkflow(ctx, wfID); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM trigger_subscriptions`).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("subscriptions left: %d", count)
	}
}
