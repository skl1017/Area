package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
)

const schedulerBatchLimit = 100

// SubscriptionRepository persists trigger_subscriptions and seen_events.
type SubscriptionRepository struct {
	pool *pgxpool.Pool
}

// NewSubscriptionRepository returns a SubscriptionRepository.
func NewSubscriptionRepository(pool *pgxpool.Pool) *SubscriptionRepository {
	return &SubscriptionRepository{pool: pool}
}

// UpsertActivated creates or resets a subscription in baseline state.
func (r *SubscriptionRepository) UpsertActivated(ctx context.Context, act domain.Activation) error {
	q := querier(ctx, r.pool)

	var subID int64
	err := q.QueryRow(ctx, `
		INSERT INTO trigger_subscriptions (
			workflow_id, version, user_id, trigger_type, config, connection_id,
			mode, interval_sec, next_poll_at, cursor, status, consecutive_failures
		) VALUES ($1,$2,$3,$4,$5,$6,'poll',$7,now(),NULL,'baseline',0)
		ON CONFLICT (workflow_id) DO UPDATE SET
			version = EXCLUDED.version,
			user_id = EXCLUDED.user_id,
			trigger_type = EXCLUDED.trigger_type,
			config = EXCLUDED.config,
			connection_id = EXCLUDED.connection_id,
			interval_sec = EXCLUDED.interval_sec,
			next_poll_at = EXCLUDED.next_poll_at,
			cursor = NULL,
			status = 'baseline',
			consecutive_failures = 0
		RETURNING id`,
		act.WorkflowID, act.Version, act.UserID, act.TriggerType, act.Config, act.ConnectionID, act.IntervalSec,
	).Scan(&subID)
	if err != nil {
		return fmt.Errorf("upsert subscription: %w", err)
	}

	if _, err := q.Exec(ctx, `DELETE FROM seen_events WHERE subscription_id = $1`, subID); err != nil {
		return fmt.Errorf("clear seen_events: %w", err)
	}

	return nil
}

// DeleteByWorkflow removes a subscription and cascades seen_events.
func (r *SubscriptionRepository) DeleteByWorkflow(ctx context.Context, workflowID uuid.UUID) error {
	_, err := querier(ctx, r.pool).Exec(ctx, `DELETE FROM trigger_subscriptions WHERE workflow_id = $1`, workflowID)
	return err
}

// GetByID loads a subscription or returns nil if missing.
func (r *SubscriptionRepository) GetByID(ctx context.Context, id int64) (*domain.Subscription, error) {
	var sub domain.Subscription
	var cursor *string
	var conn *uuid.UUID
	var status string
	err := querier(ctx, r.pool).QueryRow(ctx, `
		SELECT id, workflow_id, version, user_id, trigger_type, config, connection_id,
		       cursor, status, interval_sec, next_poll_at
		FROM trigger_subscriptions WHERE id = $1`, id,
	).Scan(&sub.ID, &sub.WorkflowID, &sub.Version, &sub.UserID, &sub.TriggerType,
		&sub.Config, &conn, &cursor, &status, &sub.IntervalSec, &sub.NextPollAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	sub.ConnectionID = conn
	sub.Cursor = cursor
	sub.Status = domain.Status(status)
	return &sub, nil
}

// ClaimDue locks due subscriptions, advances next_poll_at, and returns claimed rows.
func (r *SubscriptionRepository) ClaimDue(ctx context.Context, limit int) ([]domain.ClaimedSubscription, error) {
	if limit <= 0 {
		limit = schedulerBatchLimit
	}
	rows, err := querier(ctx, r.pool).Query(ctx, `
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
		limit,
	)
	if err != nil {
		return nil, fmt.Errorf("claim subscriptions: %w", err)
	}
	defer rows.Close()

	var claimed []domain.ClaimedSubscription
	for rows.Next() {
		var c domain.ClaimedSubscription
		if err := rows.Scan(&c.ID, &c.TriggerType, &c.Config, &c.ConnectionID, &c.Cursor, &c.IntervalSec); err != nil {
			return nil, err
		}
		claimed = append(claimed, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return claimed, nil
}

// CompleteBaseline records initial seen keys and cursor, then marks active.
func (r *SubscriptionRepository) CompleteBaseline(ctx context.Context, subscriptionID int64, cursor string, eventKeys []string) error {
	q := querier(ctx, r.pool)

	var status string
	if err := q.QueryRow(ctx,
		`SELECT status FROM trigger_subscriptions WHERE id = $1 FOR UPDATE`,
		subscriptionID,
	).Scan(&status); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return err
	}
	if status != string(domain.StatusBaseline) {
		return nil
	}

	for _, key := range eventKeys {
		if key == "" {
			continue
		}
		if _, err := q.Exec(ctx, `
			INSERT INTO seen_events (subscription_id, event_key) VALUES ($1, $2)
			ON CONFLICT DO NOTHING`, subscriptionID, key); err != nil {
			return err
		}
	}

	_, err := q.Exec(ctx, `
		UPDATE trigger_subscriptions SET cursor = $2, status = 'active' WHERE id = $1`,
		subscriptionID, cursor)
	return err
}

// UpdateCursorOnly updates the opaque cursor for an active subscription.
func (r *SubscriptionRepository) UpdateCursorOnly(ctx context.Context, subscriptionID int64, cursor string) error {
	_, err := querier(ctx, r.pool).Exec(ctx, `
		UPDATE trigger_subscriptions SET cursor = $2
		WHERE id = $1 AND status = 'active'`, subscriptionID, cursor)
	return err
}
