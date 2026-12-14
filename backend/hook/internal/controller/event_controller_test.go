package controller_test

import (
	"context"
	"encoding/json"
	"log/slog"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/controller"
	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/hooktest"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
)

func TestHandleTriggerPolledBaseline(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	subRepo := repository.NewSubscriptionRepository(pool)
	tx := repository.NewTransactor(pool)

	wfID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	trigger, _ := json.Marshal(map[string]any{
		"type":   "github.issue_opened",
		"config": map[string]any{},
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
		return subRepo.UpsertActivated(ctx, act, time.Date(2026, 1, 2, 0, 0, 0, 0, time.UTC))
	}); err != nil {
		t.Fatal(err)
	}

	var subID int64
	if err := pool.QueryRow(ctx, `SELECT id FROM trigger_subscriptions WHERE workflow_id = $1`, wfID).Scan(&subID); err != nil {
		t.Fatal(err)
	}

	data, err := json.Marshal(messaging.TriggerPolledData{
		SubscriptionID: subID,
		Version:        1,
		Events: []messaging.TriggerPolledEvent{
			{Key: "1:opened", OccurredAt: "2026-01-01T00:00:00.000Z", Data: json.RawMessage(`{}`)},
			{Key: "2:opened", OccurredAt: "2026-01-01T00:00:00.000Z", Data: json.RawMessage(`{}`)},
		},
		Cursor: "2",
	})
	if err != nil {
		t.Fatal(err)
	}
	payload, err := json.Marshal(messaging.Envelope{
		MessageID:     "msg-1",
		Type:          messaging.TypeTriggerPolled,
		SchemaVersion: 1,
		OccurredAt:    "2026-01-01T00:00:00.000Z",
		Attempt:       1,
		Data:          data,
	})
	if err != nil {
		t.Fatal(err)
	}

	seenRepo := repository.NewSeenEventRepository(pool)
	outboxRepo := repository.NewOutboxRepository(pool)
	ec := controller.NewEventController(nil, subRepo, seenRepo, outboxRepo, tx, 60, slog.Default())
	if err := ec.HandleDelivery(ctx, payload); err != nil {
		t.Fatal(err)
	}

	var status string
	if err := pool.QueryRow(ctx, `SELECT status FROM trigger_subscriptions WHERE id = $1`, subID).Scan(&status); err != nil {
		t.Fatal(err)
	}
	if status != "active" {
		t.Fatalf("status: %q", status)
	}
}

func TestHandleTriggerPolledInvalidKey(t *testing.T) {
	data, _ := json.Marshal(messaging.TriggerPolledData{
		SubscriptionID: 1,
		Version:        1,
		Cursor:         "c",
		Events: []messaging.TriggerPolledEvent{
			{Key: "", OccurredAt: "2026-01-01T00:00:00.000Z", Data: json.RawMessage(`{}`)},
		},
	})
	payload, _ := json.Marshal(messaging.Envelope{
		MessageID:     "msg-bad",
		Type:          messaging.TypeTriggerPolled,
		SchemaVersion: 1,
		OccurredAt:    "2026-01-01T00:00:00.000Z",
		Attempt:       1,
		Data:          data,
	})
	ec := controller.NewEventController(nil, nil, nil, nil, nil, 60, slog.Default())
	err := ec.HandleDelivery(context.Background(), payload)
	if err == nil || !controller.IsPermanent(err) {
		t.Fatalf("err=%v", err)
	}
}
