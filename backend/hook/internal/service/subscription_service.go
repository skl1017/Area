package service

import (
	"context"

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
func (s *SubscriptionService) Activate(ctx context.Context, data messaging.WorkflowLifecycleData) error {
	act, err := domain.NewActivation(data, s.defaultPoll)
	if err != nil {
		return err
	}
	return s.tx.InTx(ctx, func(ctx context.Context) error {
		return s.subs.UpsertActivated(ctx, act)
	})
}

// Deactivate removes the subscription for a workflow.
func (s *SubscriptionService) Deactivate(ctx context.Context, workflowID string) error {
	wid, err := domain.ParseWorkflowID(workflowID)
	if err != nil {
		return err
	}
	return s.subs.DeleteByWorkflow(ctx, wid)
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

	keys := domain.EventKeys(data.Events)

	switch sub.Status {
	case domain.StatusBaseline:
		return s.tx.InTx(ctx, func(ctx context.Context) error {
			return s.subs.CompleteBaseline(ctx, data.SubscriptionID, data.Cursor, keys)
		})
	case domain.StatusActive:
		return s.subs.UpdateCursorOnly(ctx, data.SubscriptionID, data.Cursor)
	default:
		return nil
	}
}
