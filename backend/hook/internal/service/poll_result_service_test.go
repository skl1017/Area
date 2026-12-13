package service_test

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
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

func TestPollResultDoubleDeliveryOneRun(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	subRepo := repository.NewSubscriptionRepository(pool)
	seenRepo := repository.NewSeenEventRepository(pool)
	outboxRepo := repository.NewOutboxRepository(pool)
	tx := repository.NewTransactor(pool)
	svc := service.NewPollResultService(subRepo, seenRepo, outboxRepo, tx)

	wfID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	trigger, _ := json.Marshal(map[string]any{"type": "github.issue_opened", "config": map[string]any{}})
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
		return subRepo.UpsertActivated(ctx, act, time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC))
	}); err != nil {
		t.Fatal(err)
	}

	var subID int64
	if err := pool.QueryRow(ctx, `SELECT id FROM trigger_subscriptions WHERE workflow_id = $1`, wfID).Scan(&subID); err != nil {
		t.Fatal(err)
	}

	// Finish baseline without runs.
	baseline := messaging.TriggerPolledData{
		SubscriptionID: subID,
		Version:        1,
		Cursor:         "0",
		Events: []messaging.TriggerPolledEvent{
			{Key: "old:opened", OccurredAt: "2026-01-01T00:00:00.000Z", Data: json.RawMessage(`{}`)},
		},
	}
	if err := svc.HandlePolled(ctx, baseline); err != nil {
		t.Fatal(err)
	}

	polled := messaging.TriggerPolledData{
		SubscriptionID: subID,
		Version:        1,
		Cursor:         "1",
		Events: []messaging.TriggerPolledEvent{
			{Key: "ev-1", OccurredAt: "2026-01-02T12:00:00.000Z", Data: json.RawMessage(`{"id":1}`)},
		},
	}
	if err := svc.HandlePolled(ctx, polled); err != nil {
		t.Fatal(err)
	}
	if err := svc.HandlePolled(ctx, polled); err != nil {
		t.Fatal(err)
	}

	var runCount, queuedCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM outbox WHERE routing_key = $1`, messaging.RKWorkflowRun).Scan(&runCount); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM outbox WHERE routing_key = $1`, messaging.RKRunQueued).Scan(&queuedCount); err != nil {
		t.Fatal(err)
	}
	if runCount != 1 || queuedCount != 1 {
		t.Fatalf("outbox runs=%d queued=%d, want 1 each", runCount, queuedCount)
	}
}

func TestPollResultDuplicateKeysInBatch(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	subRepo := repository.NewSubscriptionRepository(pool)
	seenRepo := repository.NewSeenEventRepository(pool)
	outboxRepo := repository.NewOutboxRepository(pool)
	tx := repository.NewTransactor(pool)
	svc := service.NewPollResultService(subRepo, seenRepo, outboxRepo, tx)

	wfID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	trigger, _ := json.Marshal(map[string]any{"type": "github.issue_opened", "config": map[string]any{}})
	act, _ := domain.NewActivation(messaging.WorkflowLifecycleData{
		WorkflowID: wfID.String(), Version: 1, UserID: userID.String(), Trigger: trigger,
	}, 60)
	_ = tx.InTx(ctx, func(ctx context.Context) error {
		return subRepo.UpsertActivated(ctx, act, time.Now())
	})
	var subID int64
	_ = pool.QueryRow(ctx, `SELECT id FROM trigger_subscriptions WHERE workflow_id = $1`, wfID).Scan(&subID)
	_, _ = pool.Exec(ctx, `UPDATE trigger_subscriptions SET status = 'active' WHERE id = $1`, subID)

	data := messaging.TriggerPolledData{
		SubscriptionID: subID,
		Version:        1,
		Cursor:         "x",
		Events: []messaging.TriggerPolledEvent{
			{Key: "dup", OccurredAt: "2026-01-02T12:00:00.000Z", Data: json.RawMessage(`{}`)},
			{Key: "dup", OccurredAt: "2026-01-02T12:01:00.000Z", Data: json.RawMessage(`{"second":true}`)},
		},
	}
	if err := svc.HandlePolled(ctx, data); err != nil {
		t.Fatal(err)
	}
	var n int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM outbox WHERE routing_key = $1`, messaging.RKWorkflowRun).Scan(&n); err != nil {
		t.Fatal(err)
	}
	if n != 1 {
		t.Fatalf("runs: %d", n)
	}
}
