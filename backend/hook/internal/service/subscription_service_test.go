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
func (f *fakeSubs) LockForPoll(context.Context, int64, int) (*domain.Subscription, error) {
	return nil, nil
}
func (f *fakeSubs) ActivateFromBaseline(context.Context, int64, int, string) error { return nil }
func (f *fakeSubs) CompletePoll(context.Context, int64, int, string) error         { return nil }

type passthroughTx struct{}

func (passthroughTx) InTx(ctx context.Context, fn func(context.Context) error) error {
	return fn(ctx)
}

func TestActivateInvalidWorkflowID(t *testing.T) {
	svc := service.NewSubscriptionService(&fakeSubs{}, passthroughTx{}, 60)
	err := svc.Activate(context.Background(), messaging.WorkflowLifecycleData{
		WorkflowID: "not-a-uuid",
		UserID:     uuid.New().String(),
		Trigger:    []byte(`{"type":"x","config":{}}`),
	}, time.Now())
	if err == nil {
		t.Fatal("expected error")
	}
}
