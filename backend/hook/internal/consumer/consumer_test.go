package consumer_test

import (
	"context"
	"encoding/json"
	"log/slog"
	"testing"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/consumer"
	"github.com/rayan-ouer/Area/backend/hook/internal/hooktest"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
	"github.com/rayan-ouer/Area/backend/hook/internal/subscription"
)

func TestHandleTriggerPolledBaseline(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	store := subscription.NewStore(pool, 60)
	wfID := uuid.Must(uuid.NewV7())
	userID := uuid.Must(uuid.NewV7())
	trigger, _ := json.Marshal(map[string]any{
		"type":   "github.issue_opened",
		"config": map[string]any{},
	})
	if err := store.UpsertActivated(ctx, messaging.WorkflowLifecycleData{
		WorkflowID: wfID.String(),
		Version:    1,
		UserID:     userID.String(),
		Trigger:    trigger,
	}); err != nil {
		t.Fatal(err)
	}

	var subID int64
	if err := pool.QueryRow(ctx, `SELECT id FROM trigger_subscriptions WHERE workflow_id = $1`, wfID).Scan(&subID); err != nil {
		t.Fatal(err)
	}

	data, err := json.Marshal(messaging.TriggerPolledData{
		SubscriptionID: subID,
		Events: []messaging.TriggerPolledEvent{
			{Key: "1:opened"},
			{Key: "2:opened"},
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

	h := consumer.NewHandler(store, slog.Default())
	if err := h.HandleDelivery(ctx, payload); err != nil {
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
