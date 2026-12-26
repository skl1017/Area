package repository_test

import (
	"context"
	"encoding/json"
	"testing"
	"time"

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
	seenRepo := repository.NewSeenEventRepository(pool)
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
	activateAt := time.Date(2026, 1, 2, 12, 0, 0, 0, time.UTC)
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, act, activateAt)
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

	if _, err := pool.Exec(ctx, `UPDATE trigger_subscriptions SET poll_requested_at = now() WHERE id = $1`, subID); err != nil {
		t.Fatal(err)
	}
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		if _, err := seenRepo.MarkSeen(ctx, subID, []string{"40:opened", "41:opened", "42:opened"}); err != nil {
			return err
		}
		return repo.ActivateFromBaseline(ctx, subID, 1, "42")
	}); err != nil {
		t.Fatal(err)
	}
	var requestedAt *time.Time
	if err := pool.QueryRow(ctx, `SELECT poll_requested_at FROM trigger_subscriptions WHERE id = $1`, subID).Scan(&requestedAt); err != nil {
		t.Fatal(err)
	}
	if requestedAt != nil {
		t.Fatal("baseline completion left poll_requested_at set")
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
	activateV2At := time.Date(2026, 1, 2, 13, 0, 0, 0, time.UTC)
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, act, activateV2At)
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

	deactivateAt := time.Date(2026, 1, 3, 12, 0, 0, 0, time.UTC)
	if err := repo.DeactivateWorkflow(ctx, wfID, 2, deactivateAt); err != nil {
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

func TestStaleActivationAndPolledIgnored(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	repo := repository.NewSubscriptionRepository(pool)
	seenRepo := repository.NewSeenEventRepository(pool)
	tx := repository.NewTransactor(pool)

	wfID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	trigger, _ := json.Marshal(map[string]any{
		"type":   "github.issue_opened",
		"config": map[string]any{},
	})

	base := messaging.WorkflowLifecycleData{
		WorkflowID: wfID.String(),
		UserID:     userID.String(),
		Trigger:    trigger,
	}

	actV2, err := domain.NewActivation(messaging.WorkflowLifecycleData{WorkflowID: base.WorkflowID, Version: 2, UserID: base.UserID, Trigger: base.Trigger}, 60)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, actV2, time.Date(2026, 1, 10, 12, 0, 0, 0, time.UTC))
	}); err != nil {
		t.Fatal(err)
	}

	var subID int64
	var version int
	if err := pool.QueryRow(ctx, `SELECT id, version FROM trigger_subscriptions WHERE workflow_id = $1`, wfID).Scan(&subID, &version); err != nil {
		t.Fatal(err)
	}
	if version != 2 {
		t.Fatalf("version: got %d, want 2", version)
	}

	actV1, err := domain.NewActivation(messaging.WorkflowLifecycleData{WorkflowID: base.WorkflowID, Version: 1, UserID: base.UserID, Trigger: base.Trigger}, 60)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, actV1, time.Date(2026, 1, 9, 12, 0, 0, 0, time.UTC))
	}); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT version FROM trigger_subscriptions WHERE id = $1`, subID).Scan(&version); err != nil {
		t.Fatal(err)
	}
	if version != 2 {
		t.Fatalf("stale activate changed version: got %d", version)
	}

	if err := tx.InTx(ctx, func(ctx context.Context) error {
		if _, err := seenRepo.MarkSeen(ctx, subID, []string{"x:opened"}); err != nil {
			return err
		}
		return repo.ActivateFromBaseline(ctx, subID, 1, "stale")
	}); err != nil {
		t.Fatal(err)
	}
	var status string
	if err := pool.QueryRow(ctx, `SELECT status FROM trigger_subscriptions WHERE id = $1`, subID).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "baseline" {
		t.Fatalf("stale polled baseline: status %q", status)
	}

	if err := repo.DeactivateWorkflow(ctx, wfID, 2, time.Date(2026, 1, 11, 12, 0, 0, 0, time.UTC)); err != nil {
		t.Fatal(err)
	}
	actV1Retry, _ := domain.NewActivation(messaging.WorkflowLifecycleData{WorkflowID: base.WorkflowID, Version: 1, UserID: base.UserID, Trigger: base.Trigger}, 60)
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, actV1Retry, time.Date(2026, 1, 8, 12, 0, 0, 0, time.UTC))
	}); err != nil {
		t.Fatal(err)
	}
	var count int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM trigger_subscriptions WHERE workflow_id = $1`, wfID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 0 {
		t.Fatalf("stale activate after deactivate recreated subscription")
	}

	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, actV2, time.Date(2026, 1, 12, 12, 0, 0, 0, time.UTC))
	}); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM trigger_subscriptions WHERE workflow_id = $1`, wfID).Scan(&count); err != nil {
		t.Fatal(err)
	}
	if count != 1 {
		t.Fatalf("re-activate after deactivate: subscriptions %d", count)
	}
}

func TestWebhookSubscriptionActiveWithoutSchedulerClaim(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	repo := repository.NewSubscriptionRepository(pool)
	tx := repository.NewTransactor(pool)

	wfID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	webhookID := uuid.Must(uuid.NewV7())
	trigger, _ := json.Marshal(map[string]any{
		"type":   "webhook.received",
		"config": map[string]any{"webhookId": webhookID.String()},
	})

	act, err := domain.NewActivation(messaging.WorkflowLifecycleData{
		WorkflowID: wfID.String(),
		Version:    1,
		UserID:     userID.String(),
		Trigger:    trigger,
	}, 60)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, act, time.Now().UTC())
	}); err != nil {
		t.Fatal(err)
	}

	var mode, status string
	if err := pool.QueryRow(ctx,
		`SELECT mode, status FROM trigger_subscriptions WHERE workflow_id = $1`, wfID,
	).Scan(&mode, &status); err != nil {
		t.Fatal(err)
	}
	if mode != "webhook" || status != "active" {
		t.Fatalf("subscription: mode=%q status=%q, want webhook active", mode, status)
	}

	if _, err := pool.Exec(ctx,
		`UPDATE trigger_subscriptions SET next_poll_at = now() - interval '1 hour' WHERE workflow_id = $1`, wfID,
	); err != nil {
		t.Fatal(err)
	}
	claimed, err := repo.ClaimDue(ctx, 10)
	if err != nil {
		t.Fatal(err)
	}
	if len(claimed) != 0 {
		t.Fatalf("scheduler claimed webhook subscription: %+v", claimed)
	}
}

func TestSubscriptionModeSwitchOnReactivate(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	repo := repository.NewSubscriptionRepository(pool)
	tx := repository.NewTransactor(pool)

	wfID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	webhookID := uuid.Must(uuid.NewV7())

	pollTrigger, _ := json.Marshal(map[string]any{
		"type":   "github.issue_opened",
		"config": map[string]any{"repo": "acme/api"},
	})
	webhookTrigger, _ := json.Marshal(map[string]any{
		"type":   "webhook.received",
		"config": map[string]any{"webhookId": webhookID.String()},
	})

	base := messaging.WorkflowLifecycleData{
		WorkflowID: wfID.String(),
		UserID:     userID.String(),
		Version:    1,
	}

	pollAct, err := domain.NewActivation(messaging.WorkflowLifecycleData{
		WorkflowID: base.WorkflowID, Version: base.Version, UserID: base.UserID, Trigger: pollTrigger,
	}, 60)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, pollAct, time.Now().UTC())
	}); err != nil {
		t.Fatal(err)
	}

	webhookAct, err := domain.NewActivation(messaging.WorkflowLifecycleData{
		WorkflowID: base.WorkflowID, Version: 2, UserID: base.UserID, Trigger: webhookTrigger,
	}, 60)
	if err != nil {
		t.Fatal(err)
	}
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, webhookAct, time.Now().UTC())
	}); err != nil {
		t.Fatal(err)
	}

	var mode, status string
	if err := pool.QueryRow(ctx,
		`SELECT mode, status FROM trigger_subscriptions WHERE workflow_id = $1`, wfID,
	).Scan(&mode, &status); err != nil {
		t.Fatal(err)
	}
	if mode != "webhook" || status != "active" {
		t.Fatalf("after poll→webhook: mode=%q status=%q", mode, status)
	}

	pollActV3, _ := domain.NewActivation(messaging.WorkflowLifecycleData{
		WorkflowID: base.WorkflowID, Version: 3, UserID: base.UserID, Trigger: pollTrigger,
	}, 60)
	if err := tx.InTx(ctx, func(ctx context.Context) error {
		return repo.UpsertActivated(ctx, pollActV3, time.Now().UTC())
	}); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx,
		`SELECT mode, status FROM trigger_subscriptions WHERE workflow_id = $1`, wfID,
	).Scan(&mode, &status); err != nil {
		t.Fatal(err)
	}
	if mode != "poll" || status != "baseline" {
		t.Fatalf("after webhook→poll: mode=%q status=%q", mode, status)
	}
}
