package service

import "context"

const outboxBatchSize = 100

// RelayService publishes pending outbox rows to RabbitMQ.
type RelayService struct {
	outbox    OutboxRepository
	tx        Transactor
	publisher Publisher
}

// NewRelayService returns a RelayService.
func NewRelayService(outbox OutboxRepository, tx Transactor, publisher Publisher) *RelayService {
	return &RelayService{outbox: outbox, tx: tx, publisher: publisher}
}

// PublishBatch relays up to outboxBatchSize pending rows.
func (s *RelayService) PublishBatch(ctx context.Context) error {
	return s.tx.InTx(ctx, func(ctx context.Context) error {
		pending, err := s.outbox.LockPending(ctx, outboxBatchSize)
		if err != nil {
			return err
		}
		if len(pending) == 0 {
			return nil
		}

		if err := s.publisher.PublishConfirmed(ctx, pending); err != nil {
			return err
		}

		ids := make([]int64, len(pending))
		for i, rec := range pending {
			ids[i] = rec.ID
		}
		return s.outbox.MarkSent(ctx, ids)
	})
}
