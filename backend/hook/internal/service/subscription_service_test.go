package service_test

import (
	"context"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

type fakeSubs struct {
	byID map[int64]*domain.Subscription
}

func (f *fakeSubs) UpsertActivated(context.Context, domain.Activation, time.Time) error { return nil }
func (f *fakeSubs) DeactivateWorkflow(context.Context, uuid.UUID, int, time.Time) error {
	return nil
}
func (f *fakeSubs) GetByID(_ context.Context, id int64) (*domain.Subscription, error) {
	return f.byID[id], nil
}
func (f *fakeSubs) ClaimDue(context.Context, int) ([]domain.ClaimedSubscription, error) {
	return nil, nil
}
func (f *fakeSubs) CompleteBaseline(context.Context, int64, int, string, []string) error {
	return nil
}
func (f *fakeSubs) UpdateCursorOnly(context.Context, int64, int, string) error { return nil }

type passthroughTx struct{}

func (passthroughTx) InTx(ctx context.Context, fn func(context.Context) error) error {
	return fn(ctx)
}

func TestHandlePolledMissingSubscription(t *testing.T) {
	svc := service.NewSubscriptionService(&fakeSubs{byID: map[int64]*domain.Subscription{}}, passthroughTx{}, 60)
	err := svc.HandlePolled(context.Background(), messaging.TriggerPolledData{SubscriptionID: 99, Cursor: "x"})
	if err != nil {
		t.Fatal(err)
	}
}

func TestHandlePolledActiveUpdatesCursor(t *testing.T) {
	var updated bool
	subs := &fakeSubs{byID: map[int64]*domain.Subscription{
		1: {ID: 1, Version: 1, Status: domain.StatusActive},
	}}
	svc := service.NewSubscriptionService(&recordingSubs{fakeSubs: subs, updateCursor: func() { updated = true }}, passthroughTx{}, 60)
	err := svc.HandlePolled(context.Background(), messaging.TriggerPolledData{SubscriptionID: 1, Version: 1, Cursor: "c"})
	if err != nil {
		t.Fatal(err)
	}
	if !updated {
		t.Fatal("expected cursor update")
	}
}

type recordingSubs struct {
	*fakeSubs
	updateCursor func()
}

func (r *recordingSubs) UpdateCursorOnly(ctx context.Context, id int64, version int, cursor string) error {
	r.updateCursor()
	return r.fakeSubs.UpdateCursorOnly(ctx, id, version, cursor)
}

func TestHandlePolledIgnoresStaleVersion(t *testing.T) {
	var updated bool
	subs := &fakeSubs{byID: map[int64]*domain.Subscription{
		1: {ID: 1, Version: 2, Status: domain.StatusActive},
	}}
	svc := service.NewSubscriptionService(&recordingSubs{fakeSubs: subs, updateCursor: func() { updated = true }}, passthroughTx{}, 60)
	err := svc.HandlePolled(context.Background(), messaging.TriggerPolledData{
		SubscriptionID: 1,
		Version:        1,
		Cursor:         "c",
	})
	if err != nil {
		t.Fatal(err)
	}
	if updated {
		t.Fatal("expected stale polled result to be ignored")
	}
}
