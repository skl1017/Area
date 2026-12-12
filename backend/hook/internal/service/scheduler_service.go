package service

import (
	"context"
	"encoding/json"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

const schedulerBatchLimit = 100

// SchedulerService claims due subscriptions and enqueues trigger.poll jobs.
type SchedulerService struct {
	subs   SubscriptionRepository
	outbox OutboxRepository
	tx     Transactor
}

// NewSchedulerService returns a SchedulerService.
func NewSchedulerService(subs SubscriptionRepository, outbox OutboxRepository, tx Transactor) *SchedulerService {
	return &SchedulerService{subs: subs, outbox: outbox, tx: tx}
}

// Tick claims one batch and writes outbox rows in a single transaction.
func (s *SchedulerService) Tick(ctx context.Context) (int, error) {
	var count int
	err := s.tx.InTx(ctx, func(ctx context.Context) error {
		claimed, err := s.subs.ClaimDue(ctx, schedulerBatchLimit)
		if err != nil {
			return err
		}
		for _, c := range claimed {
			var connStr *string
			if c.ConnectionID != nil {
				s := c.ConnectionID.String()
				connStr = &s
			}
			payload, err := buildTriggerPollPayload(c.ID, c.TriggerType, c.Config, connStr, c.Cursor)
			if err != nil {
				return err
			}
			if err := s.outbox.Insert(ctx, domain.NewOutboxInsert{
				Exchange:   messaging.ExchangeJobs,
				RoutingKey: messaging.RKTriggerPoll,
				Payload:    payload,
			}); err != nil {
				return err
			}
		}
		count = len(claimed)
		return nil
	})
	return count, err
}

func buildTriggerPollPayload(subID int64, typ string, config json.RawMessage, conn *string, cursor *string) (json.RawMessage, error) {
	msgID, err := uuid.NewV7()
	if err != nil {
		return nil, err
	}
	data := messaging.TriggerPollData{
		SubscriptionID: subID,
		Type:           typ,
		Config:         config,
		ConnectionID:   conn,
		Cursor:         cursor,
	}
	return messaging.NewEnvelope(msgID.String(), messaging.TypeTriggerPoll, 1, data)
}
