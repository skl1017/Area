package repository

import (
	"context"
	"errors"
	"fmt"
	"time"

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

// UpsertActivated creates or resets a subscription in baseline state when the
// activation is not older than the last deactivation and the version is current.
func (r *SubscriptionRepository) UpsertActivated(ctx context.Context, act domain.Activation, occurredAt time.Time) error {
	q := querier(ctx, r.pool)

	var lastDeactivatedVersion int
	var lastDeactivatedAt time.Time
	err := q.QueryRow(ctx, `
		SELECT last_deactivated_version, last_deactivated_at
		FROM workflow_trigger_guard WHERE workflow_id = $1`,
		act.WorkflowID,
	).Scan(&lastDeactivatedVersion, &lastDeactivatedAt)
	if err != nil && !errors.Is(err, pgx.ErrNoRows) {
		return fmt.Errorf("load trigger guard: %w", err)
	}
	if err == nil && shouldIgnoreActivation(act.Version, occurredAt, lastDeactivatedVersion, lastDeactivatedAt) {
		return nil
	}

	mode := domain.SubscriptionMode(act.TriggerType)
	status := domain.StatusOnActivate(act.TriggerType)

	var subID int64
	err = q.QueryRow(ctx, `
		INSERT INTO trigger_subscriptions (
			workflow_id, version, user_id, trigger_type, config, connection_id,
			mode, interval_sec, next_poll_at, cursor, status, consecutive_failures
		) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,now(),NULL,$9,0)
		ON CONFLICT (workflow_id) DO UPDATE SET
			version = EXCLUDED.version,
			user_id = EXCLUDED.user_id,
			trigger_type = EXCLUDED.trigger_type,
			config = EXCLUDED.config,
			connection_id = EXCLUDED.connection_id,
			mode = EXCLUDED.mode,
			interval_sec = EXCLUDED.interval_sec,
			next_poll_at = EXCLUDED.next_poll_at,
			cursor = NULL,
			status = EXCLUDED.status,
			consecutive_failures = 0,
			poll_requested_at = NULL
		WHERE trigger_subscriptions.version <= EXCLUDED.version
		RETURNING id`,
		act.WorkflowID, act.Version, act.UserID, act.TriggerType, act.Config, act.ConnectionID,
		string(mode), act.IntervalSec, string(status),
	).Scan(&subID)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return fmt.Errorf("upsert subscription: %w", err)
	}

	if _, err := q.Exec(ctx, `DELETE FROM seen_events WHERE subscription_id = $1`, subID); err != nil {
		return fmt.Errorf("clear seen_events: %w", err)
	}

	return nil
}

func shouldIgnoreActivation(version int, occurredAt time.Time, lastDeactivatedVersion int, lastDeactivatedAt time.Time) bool {
	if version < lastDeactivatedVersion {
		return true
	}
	if version > lastDeactivatedVersion {
		return false
	}
	return !occurredAt.After(lastDeactivatedAt)
}

// DeactivateWorkflow records a deactivation and removes the subscription when the event is current.
func (r *SubscriptionRepository) DeactivateWorkflow(ctx context.Context, workflowID uuid.UUID, version int, occurredAt time.Time) error {
	q := querier(ctx, r.pool)

	_, err := q.Exec(ctx, `
		INSERT INTO workflow_trigger_guard (workflow_id, last_deactivated_version, last_deactivated_at)
		VALUES ($1, $2, $3)
		ON CONFLICT (workflow_id) DO UPDATE SET
			last_deactivated_version = EXCLUDED.last_deactivated_version,
			last_deactivated_at = EXCLUDED.last_deactivated_at
		WHERE EXCLUDED.last_deactivated_version >= workflow_trigger_guard.last_deactivated_version`,
		workflowID, version, occurredAt,
	)
	if err != nil {
		return fmt.Errorf("record deactivation guard: %w", err)
	}

	_, err = q.Exec(ctx, `
		DELETE FROM trigger_subscriptions
		WHERE workflow_id = $1 AND version <= $2`, workflowID, version)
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

// ClaimDue locks due subscriptions that have no poll in flight, advances next_poll_at,
// records poll_requested_at, and returns claimed rows.
// A poll stays in flight until trigger.polled clears poll_requested_at, or until one
// interval has elapsed so a lost message can be replaced.
func (r *SubscriptionRepository) ClaimDue(ctx context.Context, limit int) ([]domain.ClaimedSubscription, error) {
	if limit <= 0 {
		limit = schedulerBatchLimit
	}
	rows, err := querier(ctx, r.pool).Query(ctx, `
		WITH due AS (
			SELECT id FROM trigger_subscriptions
			WHERE next_poll_at <= now()
			  AND mode = 'poll'
			  AND status IN ('baseline', 'active')
			  AND (
			    poll_requested_at IS NULL
			    OR poll_requested_at <= now() - GREATEST(interval_sec, 1) * interval '1 second'
			  )
			ORDER BY next_poll_at
			LIMIT $1
			FOR UPDATE SKIP LOCKED
		)
		UPDATE trigger_subscriptions s
		SET next_poll_at = now() + (s.interval_sec * (1 + random() * 0.1)) * interval '1 second',
		    poll_requested_at = now()
		FROM due
		WHERE s.id = due.id
		RETURNING s.id, s.version, s.user_id, s.trigger_type, s.config, s.connection_id, s.cursor, s.interval_sec`,
		limit,
	)
	if err != nil {
		return nil, fmt.Errorf("claim subscriptions: %w", err)
	}
	defer rows.Close()

	var claimed []domain.ClaimedSubscription
	for rows.Next() {
		var c domain.ClaimedSubscription
		if err := rows.Scan(&c.ID, &c.Version, &c.UserID, &c.TriggerType, &c.Config, &c.ConnectionID, &c.Cursor, &c.IntervalSec); err != nil {
			return nil, err
		}
		claimed = append(claimed, c)
	}
	if err := rows.Err(); err != nil {
		return nil, err
	}
	return claimed, nil
}

// LockForPoll locks the subscription row when id and version match.
func (r *SubscriptionRepository) LockForPoll(ctx context.Context, subscriptionID int64, version int) (*domain.Subscription, error) {
	var sub domain.Subscription
	var cursor *string
	var conn *uuid.UUID
	var status string
	err := querier(ctx, r.pool).QueryRow(ctx, `
		SELECT id, workflow_id, version, user_id, trigger_type, config, connection_id,
		       cursor, status, interval_sec, next_poll_at
		FROM trigger_subscriptions
		WHERE id = $1 AND version = $2
		FOR UPDATE`,
		subscriptionID, version,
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

// ActivateFromBaseline marks a baseline subscription active and stores the cursor.
func (r *SubscriptionRepository) ActivateFromBaseline(ctx context.Context, subscriptionID int64, version int, cursor string) error {
	_, err := querier(ctx, r.pool).Exec(ctx, `
		UPDATE trigger_subscriptions
		SET cursor = $3, status = 'active', poll_requested_at = NULL
		WHERE id = $1 AND version = $2 AND status = 'baseline'`,
		subscriptionID, version, cursor)
	return err
}

// CompletePoll stores the cursor and clears poll_requested_at after a poll is applied.
func (r *SubscriptionRepository) CompletePoll(ctx context.Context, subscriptionID int64, version int, cursor string) error {
	_, err := querier(ctx, r.pool).Exec(ctx, `
		UPDATE trigger_subscriptions
		SET cursor = $3, poll_requested_at = NULL
		WHERE id = $1 AND version = $2 AND status IN ('baseline', 'active')`,
		subscriptionID, version, cursor)
	return err
}
