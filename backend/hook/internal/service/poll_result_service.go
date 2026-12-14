package service

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

// PollResultService applies trigger.polled results with dedup and run enqueue.
type PollResultService struct {
	subs   SubscriptionRepository
	seen   SeenEventRepository
	outbox OutboxRepository
	tx     Transactor
}

// SeenEventRepository marks provider event keys as seen.
type SeenEventRepository interface {
	MarkSeen(ctx context.Context, subscriptionID int64, keys []string) ([]string, error)
}

// NewPollResultService returns a PollResultService.
func NewPollResultService(subs SubscriptionRepository, seen SeenEventRepository, outbox OutboxRepository, tx Transactor) *PollResultService {
	return &PollResultService{subs: subs, seen: seen, outbox: outbox, tx: tx}
}

// HandlePolled deduplicates events and enqueues workflow.run jobs for new ones.
func (s *PollResultService) HandlePolled(ctx context.Context, data messaging.TriggerPolledData) error {
	events, err := polledEventsFromDTO(data.Events)
	if err != nil {
		return errors.Join(domain.ErrInvalidInput, err)
	}
	events = domain.UniqueByKey(events)

	return s.tx.InTx(ctx, func(ctx context.Context) error {
		sub, err := s.subs.LockForPoll(ctx, data.SubscriptionID, data.Version)
		if err != nil {
			return err
		}
		if sub == nil {
			return nil
		}

		keys := eventKeys(events)
		newKeys, err := s.seen.MarkSeen(ctx, data.SubscriptionID, keys)
		if err != nil {
			return err
		}
		newSet := make(map[string]struct{}, len(newKeys))
		for _, k := range newKeys {
			newSet[k] = struct{}{}
		}

		identity := messaging.WorkflowRunFromSubscription{
			WorkflowID: sub.WorkflowID.String(),
			Version:    sub.Version,
			UserID:     sub.UserID.String(),
		}
		queuedAt := time.Now().UTC()

		switch sub.Status {
		case domain.StatusBaseline:
			return s.subs.ActivateFromBaseline(ctx, data.SubscriptionID, data.Version, data.Cursor)
		case domain.StatusActive:
			for _, ev := range events {
				if _, ok := newSet[ev.Key]; !ok {
					continue
				}
				if err := s.enqueueRun(ctx, identity, ev, queuedAt); err != nil {
					return err
				}
			}
			return s.subs.CompletePoll(ctx, data.SubscriptionID, data.Version, data.Cursor)
		default:
			return nil
		}
	})
}

func (s *PollResultService) enqueueRun(ctx context.Context, sub messaging.WorkflowRunFromSubscription, ev domain.PolledEvent, queuedAt time.Time) error {
	runID, err := uuid.NewV7()
	if err != nil {
		return fmt.Errorf("run id: %w", err)
	}
	runIDStr := runID.String()
	triggerEv := messaging.WorkflowRunTriggerEvent{
		Key:        ev.Key,
		OccurredAt: messaging.FormatOccurredAt(ev.OccurredAt),
		Data:       ev.Data,
	}
	runPayload, err := messaging.NewWorkflowRunEnvelope(runIDStr, &sub, triggerEv)
	if err != nil {
		return err
	}
	queuedPayload, err := messaging.NewRunQueuedEnvelope(runIDStr, &sub, ev.Key, queuedAt)
	if err != nil {
		return err
	}
	if err := s.outbox.Insert(ctx, domain.NewOutboxInsert{
		Exchange:   messaging.ExchangeJobs,
		RoutingKey: messaging.RKWorkflowRun,
		Payload:    runPayload,
	}); err != nil {
		return err
	}
	return s.outbox.Insert(ctx, domain.NewOutboxInsert{
		Exchange:   messaging.ExchangeEvents,
		RoutingKey: messaging.RKRunQueued,
		Payload:    queuedPayload,
	})
}

func polledEventsFromDTO(events []messaging.TriggerPolledEvent) ([]domain.PolledEvent, error) {
	out := make([]domain.PolledEvent, 0, len(events))
	for i, ev := range events {
		ts, err := messaging.ParseOccurredAt(ev.OccurredAt)
		if err != nil {
			return nil, fmt.Errorf("events[%d]: %w", i, err)
		}
		data := ev.Data
		if len(data) == 0 {
			data = json.RawMessage(`{}`)
		}
		out = append(out, domain.PolledEvent{Key: ev.Key, OccurredAt: ts, Data: data})
	}
	return out, nil
}

func eventKeys(events []domain.PolledEvent) []string {
	keys := make([]string, 0, len(events))
	for _, ev := range events {
		keys = append(keys, ev.Key)
	}
	return keys
}
