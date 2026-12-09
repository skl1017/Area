// Package scheduler claims due trigger subscriptions and enqueues trigger.poll.
package scheduler

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

const batchLimit = 100

// Runner claims due subscriptions and enqueues trigger.poll outbox rows.
type Runner struct {
	pool   *pgxpool.Pool
	logger *slog.Logger
}

// NewRunner returns a scheduler runner.
func NewRunner(pool *pgxpool.Pool, logger *slog.Logger) *Runner {
	if logger == nil {
		logger = slog.Default()
	}
	return &Runner{pool: pool, logger: logger}
}

type claimedSub struct {
	ID           int64
	TriggerType  string
	Config       json.RawMessage
	ConnectionID *uuid.UUID
	Cursor       *string
	IntervalSec  int
}

// Tick claims one batch and writes outbox rows in a single transaction.
func (r *Runner) Tick(ctx context.Context) (int, error) {
	tx, err := r.pool.Begin(ctx)
	if err != nil {
		return 0, err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	rows, err := tx.Query(ctx, `
		WITH due AS (
			SELECT id FROM trigger_subscriptions
			WHERE next_poll_at <= now() AND status IN ('baseline', 'active')
			ORDER BY next_poll_at
			LIMIT $1
			FOR UPDATE SKIP LOCKED
		)
		UPDATE trigger_subscriptions s
		SET next_poll_at = now() + (s.interval_sec * (1 + random() * 0.1)) * interval '1 second'
		FROM due
		WHERE s.id = due.id
		RETURNING s.id, s.trigger_type, s.config, s.connection_id, s.cursor, s.interval_sec`,
		batchLimit,
	)
	if err != nil {
		return 0, fmt.Errorf("claim subscriptions: %w", err)
	}
	defer rows.Close()

	var claimed []claimedSub
	for rows.Next() {
		var c claimedSub
		if err := rows.Scan(&c.ID, &c.TriggerType, &c.Config, &c.ConnectionID, &c.Cursor, &c.IntervalSec); err != nil {
			return 0, err
		}
		claimed = append(claimed, c)
	}
	if err := rows.Err(); err != nil {
		return 0, err
	}

	for _, c := range claimed {
		var connStr *string
		if c.ConnectionID != nil {
			s := c.ConnectionID.String()
			connStr = &s
		}
		payload, err := buildTriggerPollPayload(c.ID, c.TriggerType, c.Config, connStr, c.Cursor)
		if err != nil {
			return 0, err
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO outbox (exchange, routing_key, payload) VALUES ($1, $2, $3)`,
			messaging.ExchangeJobs, messaging.RKTriggerPoll, payload,
		); err != nil {
			return 0, fmt.Errorf("insert outbox: %w", err)
		}
	}

	if err := tx.Commit(ctx); err != nil {
		return 0, err
	}
	return len(claimed), nil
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

// Loop runs Tick every second until ctx is cancelled.
func (r *Runner) Loop(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			n, err := r.Tick(ctx)
			if err != nil && ctx.Err() == nil {
				r.logger.Error("scheduler tick failed", "error", err)
			} else if n > 0 {
				r.logger.Debug("scheduler claimed subscriptions", "count", n)
			}
		}
	}
}
