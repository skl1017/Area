package repository

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
)

const outboxBatchSize = 100

// OutboxRepository persists the transactional outbox.
type OutboxRepository struct {
	pool *pgxpool.Pool
}

// NewOutboxRepository returns an OutboxRepository.
func NewOutboxRepository(pool *pgxpool.Pool) *OutboxRepository {
	return &OutboxRepository{pool: pool}
}

// Insert adds one outbox row in the current transaction when present.
func (r *OutboxRepository) Insert(ctx context.Context, row domain.NewOutboxInsert) error {
	var expiration any
	if row.ExpirationMs > 0 {
		expiration = row.ExpirationMs
	}
	_, err := querier(ctx, r.pool).Exec(ctx, `
		INSERT INTO outbox (exchange, routing_key, payload, expiration_ms) VALUES ($1, $2, $3, $4)`,
		row.Exchange, row.RoutingKey, row.Payload, expiration,
	)
	if err != nil {
		return fmt.Errorf("insert outbox: %w", err)
	}
	return nil
}

// LockPending selects unsent rows with FOR UPDATE SKIP LOCKED.
func (r *OutboxRepository) LockPending(ctx context.Context, limit int) ([]domain.OutboxMessage, error) {
	if limit <= 0 {
		limit = outboxBatchSize
	}
	qrows, err := querier(ctx, r.pool).Query(ctx, `
		SELECT id, exchange, routing_key, payload::text, expiration_ms
		FROM outbox
		WHERE sent_at IS NULL
		ORDER BY created_at
		LIMIT $1
		FOR UPDATE SKIP LOCKED`, limit)
	if err != nil {
		return nil, err
	}
	defer qrows.Close()

	var pending []domain.OutboxMessage
	for qrows.Next() {
		var rec domain.OutboxMessage
		var expiration *int64
		if err := qrows.Scan(&rec.ID, &rec.Exchange, &rec.RoutingKey, &rec.Payload, &expiration); err != nil {
			return nil, err
		}
		if expiration != nil {
			rec.ExpirationMs = *expiration
		}
		pending = append(pending, rec)
	}
	if err := qrows.Err(); err != nil {
		return nil, err
	}
	return pending, nil
}

// MarkSent sets sent_at for the given outbox ids.
func (r *OutboxRepository) MarkSent(ctx context.Context, ids []int64) error {
	if len(ids) == 0 {
		return nil
	}
	_, err := querier(ctx, r.pool).Exec(ctx, `UPDATE outbox SET sent_at = now() WHERE id = ANY($1)`, ids)
	return err
}
