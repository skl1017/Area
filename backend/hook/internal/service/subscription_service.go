package service

import (
	"context"
	"time"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

// SubscriptionService applies lifecycle and trigger.polled rules.
type SubscriptionService struct {
	subs        SubscriptionRepository
	tx          Transactor
	defaultPoll int
}

// NewSubscriptionService returns a SubscriptionService.
func NewSubscriptionService(subs SubscriptionRepository, tx Transactor, defaultPollIntervalSec int) *SubscriptionService {
	if defaultPollIntervalSec <= 0 {
		defaultPollIntervalSec = 60
	}
	return &SubscriptionService{subs: subs, tx: tx, defaultPoll: defaultPollIntervalSec}
}

// Activate upserts a subscription in baseline state.
func (s *SubscriptionService) Activate(ctx context.Context, data messaging.WorkflowLifecycleData, occurredAt time.Time) error {
	act, err := domain.NewActivation(data, s.defaultPoll)
	if err != nil {
		return err
	}
	return s.tx.InTx(ctx, func(ctx context.Context) error {
		return s.subs.UpsertActivated(ctx, act, occurredAt)
	})
}

// Deactivate removes the subscription for a workflow when the event is current.
func (s *SubscriptionService) Deactivate(ctx context.Context, data messaging.WorkflowLifecycleData, occurredAt time.Time) error {
	wid, err := domain.ParseWorkflowID(data.WorkflowID)
	if err != nil {
		return err
	}
	return s.subs.DeactivateWorkflow(ctx, wid, data.Version, occurredAt)
}

