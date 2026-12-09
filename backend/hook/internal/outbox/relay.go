// Package outbox publishes pending outbox rows to RabbitMQ.
package outbox

import (
	"context"
	"fmt"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/hook/internal/rabbit"
)

const batchSize = 100

// Relay publishes pending outbox rows to RabbitMQ.
type Relay struct {
	pool   *pgxpool.Pool
	amqp   *rabbit.Conn
	logger *slog.Logger
}

// NewRelay returns an outbox relay.
func NewRelay(pool *pgxpool.Pool, amqpConn *rabbit.Conn, logger *slog.Logger) *Relay {
	if logger == nil {
		logger = slog.Default()
	}
	return &Relay{pool: pool, amqp: amqpConn, logger: logger}
}

type row struct {
	id         int64
	exchange   string
	routingKey string
	payload    []byte
}

// PublishBatch relays up to batchSize pending rows.
func (r *Relay) PublishBatch(ctx context.Context) error {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return err
	}

	qrows, err := tx.Query(ctx, `
		SELECT id, exchange, routing_key, payload::text
		FROM outbox
		WHERE sent_at IS NULL
		ORDER BY created_at
		LIMIT $1
		FOR UPDATE SKIP LOCKED`, batchSize)
	if err != nil {
		_ = tx.Rollback(ctx)
		return err
	}

	var pending []row
	for qrows.Next() {
		var rec row
		if err := qrows.Scan(&rec.id, &rec.exchange, &rec.routingKey, &rec.payload); err != nil {
			qrows.Close()
			_ = tx.Rollback(ctx)
			return err
		}
		pending = append(pending, rec)
	}
	qrows.Close()
	if err := qrows.Err(); err != nil {
		_ = tx.Rollback(ctx)
		return err
	}

	if len(pending) == 0 {
		_ = tx.Rollback(ctx)
		return nil
	}

	conn, err := r.amqp.Get(ctx)
	if err != nil {
		_ = tx.Rollback(ctx)
		return err
	}

	ch, err := conn.Channel()
	if err != nil {
		_ = tx.Rollback(ctx)
		return fmt.Errorf("open channel: %w", err)
	}
	defer func() { _ = ch.Close() }()

	if err := ch.Confirm(false); err != nil {
		_ = tx.Rollback(ctx)
		return fmt.Errorf("confirm mode: %w", err)
	}
	confirmOK := ch.NotifyPublish(make(chan amqp.Confirmation, len(pending)))

	if err := rabbit.DeclareExchanges(ch); err != nil {
		_ = tx.Rollback(ctx)
		return err
	}

	for _, rec := range pending {
		if err := ch.PublishWithContext(ctx, rec.exchange, rec.routingKey, false, false, amqp.Publishing{
			ContentType:  "application/json",
			DeliveryMode: amqp.Persistent,
			Body:         rec.payload,
		}); err != nil {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("publish outbox %d: %w", rec.id, err)
		}
	}

	for range pending {
		conf := <-confirmOK
		if !conf.Ack {
			_ = tx.Rollback(ctx)
			return fmt.Errorf("publish not confirmed")
		}
	}

	ids := make([]int64, len(pending))
	for i, rec := range pending {
		ids[i] = rec.id
	}
	if _, err := tx.Exec(ctx, `UPDATE outbox SET sent_at = now() WHERE id = ANY($1)`, ids); err != nil {
		_ = tx.Rollback(ctx)
		return err
	}

	return tx.Commit(ctx)
}

// Loop publishes pending rows once per second until ctx is cancelled.
func (r *Relay) Loop(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := r.PublishBatch(ctx); err != nil && ctx.Err() == nil {
				r.logger.Error("outbox relay failed", "error", err)
			}
		}
	}
}
