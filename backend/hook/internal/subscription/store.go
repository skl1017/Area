// Package subscription persists trigger subscriptions and the events already seen.
package subscription

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

// Store persists trigger_subscriptions and seen_events.
type Store struct {
	pool                *pgxpool.Pool
	defaultPollInterval int
}

// NewStore returns a Store.
func NewStore(pool *pgxpool.Pool, defaultPollIntervalSec int) *Store {
	if defaultPollIntervalSec <= 0 {
		defaultPollIntervalSec = 60
	}
	return &Store{pool: pool, defaultPollInterval: defaultPollIntervalSec}
}

// UpsertActivated creates or resets a subscription in baseline state.
func (s *Store) UpsertActivated(ctx context.Context, data messaging.WorkflowLifecycleData) error {
	var trig messaging.TriggerDefinition
	if err := json.Unmarshal(data.Trigger, &trig); err != nil {
		return fmt.Errorf("parse trigger: %w", err)
	}
	if trig.Type == "" {
		return fmt.Errorf("parse trigger: missing type")
	}
	if trig.Config == nil {
		trig.Config = json.RawMessage(`{}`)
	}

	interval := s.defaultPollInterval
	if trig.PollIntervalSec != nil && *trig.PollIntervalSec > 0 {
		interval = *trig.PollIntervalSec
	}

	workflowID, err := uuid.Parse(data.WorkflowID)
	if err != nil {
		return fmt.Errorf("workflowId: %w", err)
	}
	userID, err := uuid.Parse(data.UserID)
	if err != nil {
		return fmt.Errorf("userId: %w", err)
	}

	var connID *uuid.UUID
	if trig.ConnectionID != nil && *trig.ConnectionID != "" {
		parsed, err := uuid.Parse(*trig.ConnectionID)
		if err != nil {
			return fmt.Errorf("connectionId: %w", err)
		}
		connID = &parsed
	}

	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var subID int64
	err = tx.QueryRow(ctx, `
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
		workflowID, data.Version, userID, trig.Type, trig.Config, connID, interval,
	).Scan(&subID)
	if err != nil {
		return fmt.Errorf("upsert subscription: %w", err)
	}

	if _, err := tx.Exec(ctx, `DELETE FROM seen_events WHERE subscription_id = $1`, subID); err != nil {
		return fmt.Errorf("clear seen_events: %w", err)
	}

	return tx.Commit(ctx)
}

// DeleteByWorkflow removes a subscription and cascades seen_events.
func (s *Store) DeleteByWorkflow(ctx context.Context, workflowID string) error {
	wid, err := uuid.Parse(workflowID)
	if err != nil {
		return fmt.Errorf("workflowId: %w", err)
	}
	tag, err := s.pool.Exec(ctx, `DELETE FROM trigger_subscriptions WHERE workflow_id = $1`, wid)
	if err != nil {
		return err
	}
	if tag.RowsAffected() == 0 {
		return nil
	}
	return nil
}

// Subscription is a row needed for polling and event handling.
type Subscription struct {
	ID           int64
	WorkflowID   uuid.UUID
	Version      int
	UserID       uuid.UUID
	TriggerType  string
	Config       json.RawMessage
	ConnectionID *uuid.UUID
	Cursor       *string
	Status       string
	IntervalSec  int
	NextPollAt   time.Time
}

// GetByID loads a subscription or returns nil if missing.
func (s *Store) GetByID(ctx context.Context, id int64) (*Subscription, error) {
	var sub Subscription
	var cursor *string
	var conn *uuid.UUID
	err := s.pool.QueryRow(ctx, `
		SELECT id, workflow_id, version, user_id, trigger_type, config, connection_id,
		       cursor, status, interval_sec, next_poll_at
		FROM trigger_subscriptions WHERE id = $1`, id,
	).Scan(&sub.ID, &sub.WorkflowID, &sub.Version, &sub.UserID, &sub.TriggerType,
		&sub.Config, &conn, &cursor, &sub.Status, &sub.IntervalSec, &sub.NextPollAt)
	if err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil, nil
		}
		return nil, err
	}
	sub.ConnectionID = conn
	sub.Cursor = cursor
	return &sub, nil
}

// CompleteBaseline records initial seen keys and cursor, then marks active.
func (s *Store) CompleteBaseline(ctx context.Context, subscriptionID int64, cursor string, eventKeys []string) error {
	tx, err := s.pool.Begin(ctx)
	if err != nil {
		return err
	}
	defer func() { _ = tx.Rollback(ctx) }()

	var status string
	if err := tx.QueryRow(ctx,
		`SELECT status FROM trigger_subscriptions WHERE id = $1 FOR UPDATE`,
		subscriptionID,
	).Scan(&status); err != nil {
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		return err
	}
	if status != "baseline" {
		return tx.Commit(ctx)
	}

	for _, key := range eventKeys {
		if key == "" {
			continue
		}
		if _, err := tx.Exec(ctx, `
			INSERT INTO seen_events (subscription_id, event_key) VALUES ($1, $2)
			ON CONFLICT DO NOTHING`, subscriptionID, key); err != nil {
			return err
		}
	}

	if _, err := tx.Exec(ctx, `
		UPDATE trigger_subscriptions SET cursor = $2, status = 'active' WHERE id = $1`,
		subscriptionID, cursor); err != nil {
		return err
	}

	return tx.Commit(ctx)
}

// UpdateCursorOnly updates the opaque cursor for an active subscription (runs deferred to T059).
func (s *Store) UpdateCursorOnly(ctx context.Context, subscriptionID int64, cursor string) error {
	_, err := s.pool.Exec(ctx, `
		UPDATE trigger_subscriptions SET cursor = $2
		WHERE id = $1 AND status = 'active'`, subscriptionID, cursor)
	return err
}
