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

// HandlePolled applies trigger.polled results to the subscription.
func (s *SubscriptionService) HandlePolled(ctx context.Context, data messaging.TriggerPolledData) error {
	sub, err := s.subs.GetByID(ctx, data.SubscriptionID)
	if err != nil {
		return err
	}
	if sub == nil {
		return nil
	}
	if data.Version != sub.Version {
		return nil
	}

	keys := domain.EventKeys(data.Events)

	switch sub.Status {
	case domain.StatusBaseline:
		return s.tx.InTx(ctx, func(ctx context.Context) error {
			return s.subs.CompleteBaseline(ctx, data.SubscriptionID, data.Version, data.Cursor, keys)
		})
	case domain.StatusActive:
		return s.subs.UpdateCursorOnly(ctx, data.SubscriptionID, data.Version, data.Cursor)
	default:
		return nil
	}
}
