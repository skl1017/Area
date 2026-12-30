package repository

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rayan-ouer/Area/backend/hook/internal/cursor"
	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
)

var ErrWebhookNotFound = errors.New("webhook not found")

// WebhookRepository persists user webhooks and samples.
type WebhookRepository struct {
	pool *pgxpool.Pool
}

// NewWebhookRepository returns a WebhookRepository.
func NewWebhookRepository(pool *pgxpool.Pool) *WebhookRepository {
	return &WebhookRepository{pool: pool}
}

// ListByUser returns webhooks for userID, newest first, up to limit rows.
func (r *WebhookRepository) ListByUser(
	ctx context.Context,
	userID uuid.UUID,
	limit int,
	after *cursor.WebhookListAfter,
) ([]domain.Webhook, error) {
	q := querier(ctx, r.pool)
	args := []any{userID}
	where := `WHERE user_id = $1`
	if after != nil {
		args = append(args, after.CreatedAtUnixNano, after.ID)
		where += fmt.Sprintf(` AND (created_at, id) < (to_timestamp($%d::double precision / 1e9), $%d)`, len(args)-1, len(args))
	}
	args = append(args, limit)
	rows, err := q.Query(ctx, fmt.Sprintf(`
		SELECT id, user_id, name, source, secret_enc, created_at, last_received_at
		FROM webhooks
		%s
		ORDER BY created_at DESC, id DESC
		LIMIT $%d`, where, len(args)), args...)
	if err != nil {
		return nil, fmt.Errorf("list webhooks: %w", err)
	}
	defer rows.Close()

	var out []domain.Webhook
	for rows.Next() {
		var w domain.Webhook
		if err := rows.Scan(&w.ID, &w.UserID, &w.Name, &w.Source, &w.SecretEnc, &w.CreatedAt, &w.LastReceivedAt); err != nil {
			return nil, fmt.Errorf("scan webhook: %w", err)
		}
		out = append(out, w)
	}
	return out, rows.Err()
}

// GetByIDForUser loads one webhook owned by userID.
func (r *WebhookRepository) GetByIDForUser(ctx context.Context, userID, webhookID uuid.UUID) (domain.Webhook, error) {
	q := querier(ctx, r.pool)
	var w domain.Webhook
	err := q.QueryRow(ctx, `
		SELECT id, user_id, name, source, secret_enc, created_at, last_received_at
		FROM webhooks WHERE id = $1 AND user_id = $2`,
		webhookID, userID,
	).Scan(&w.ID, &w.UserID, &w.Name, &w.Source, &w.SecretEnc, &w.CreatedAt, &w.LastReceivedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Webhook{}, ErrWebhookNotFound
	}
	if err != nil {
		return domain.Webhook{}, fmt.Errorf("get webhook: %w", err)
	}
	return w, nil
}

// Insert creates a webhook row.
func (r *WebhookRepository) Insert(ctx context.Context, w domain.Webhook) error {
	q := querier(ctx, r.pool)
	_, err := q.Exec(ctx, `
		INSERT INTO webhooks (id, user_id, name, source, secret_enc, created_at)
		VALUES ($1, $2, $3, $4, $5, $6)`,
		w.ID, w.UserID, w.Name, w.Source, nullIfEmpty(w.SecretEnc), w.CreatedAt,
	)
	if err != nil {
		return fmt.Errorf("insert webhook: %w", err)
	}
	return nil
}

// UpdateNameAndSecret updates optional fields; when updateSecret is false, secret_enc is left unchanged.
func (r *WebhookRepository) UpdateNameAndSecret(
	ctx context.Context,
	userID, webhookID uuid.UUID,
	name *string,
	updateSecret bool,
	secretEnc []byte,
) (domain.Webhook, error) {
	q := querier(ctx, r.pool)
	var w domain.Webhook
	err := q.QueryRow(ctx, `
		UPDATE webhooks SET
			name = COALESCE($3, name),
			secret_enc = CASE WHEN $4 THEN $5 ELSE secret_enc END
		WHERE id = $1 AND user_id = $2
		RETURNING id, user_id, name, source, secret_enc, created_at, last_received_at`,
		webhookID, userID, name, updateSecret, nullIfEmpty(secretEnc),
	).Scan(&w.ID, &w.UserID, &w.Name, &w.Source, &w.SecretEnc, &w.CreatedAt, &w.LastReceivedAt)
	if errors.Is(err, pgx.ErrNoRows) {
		return domain.Webhook{}, ErrWebhookNotFound
	}
	if err != nil {
		return domain.Webhook{}, fmt.Errorf("update webhook: %w", err)
	}
	return w, nil
}

// Delete removes a webhook owned by userID.
func (r *WebhookRepository) Delete(ctx context.Context, userID, webhookID uuid.UUID) error {
	q := querier(ctx, r.pool)
	tag, err := q.Exec(ctx, `DELETE FROM webhooks WHERE id = $1 AND user_id = $2`, webhookID, userID)
	if err != nil {
		return fmt.Errorf("delete webhook: %w", err)
	}
	if tag.RowsAffected() == 0 {
		return ErrWebhookNotFound
	}
	return nil
}

// ListSamples returns stored payload examples for a webhook owned by userID.
func (r *WebhookRepository) ListSamples(ctx context.Context, userID, webhookID uuid.UUID) ([]domain.WebhookSample, error) {
	q := querier(ctx, r.pool)
	var owner uuid.UUID
	err := q.QueryRow(ctx, `SELECT user_id FROM webhooks WHERE id = $1`, webhookID).Scan(&owner)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrWebhookNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("load webhook owner: %w", err)
	}
	if owner != userID {
		return nil, ErrWebhookNotFound
	}

	rows, err := q.Query(ctx, `
		SELECT event, body, received_at
		FROM webhook_samples
		WHERE webhook_id = $1
		ORDER BY event ASC`, webhookID)
	if err != nil {
		return nil, fmt.Errorf("list samples: %w", err)
	}
	defer rows.Close()

	var out []domain.WebhookSample
	for rows.Next() {
		var s domain.WebhookSample
		if err := rows.Scan(&s.Event, &s.Body, &s.ReceivedAt); err != nil {
			return nil, fmt.Errorf("scan sample: %w", err)
		}
		out = append(out, s)
	}
	return out, rows.Err()
}

// EnabledWorkflowsUsingWebhook lists workflow ids still subscribed with this webhookId.
func (r *WebhookRepository) EnabledWorkflowsUsingWebhook(ctx context.Context, webhookID uuid.UUID) ([]uuid.UUID, error) {
	q := querier(ctx, r.pool)
	rows, err := q.Query(ctx, `
		SELECT workflow_id
		FROM trigger_subscriptions
		WHERE trigger_type = 'webhook.received'
		  AND config->>'webhookId' = $1
		ORDER BY workflow_id`,
		webhookID.String(),
	)
	if err != nil {
		return nil, fmt.Errorf("list workflows using webhook: %w", err)
	}
	defer rows.Close()

	var ids []uuid.UUID
	for rows.Next() {
		var id uuid.UUID
		if err := rows.Scan(&id); err != nil {
			return nil, fmt.Errorf("scan workflow id: %w", err)
		}
		ids = append(ids, id)
	}
	return ids, rows.Err()
}

func nullIfEmpty(b []byte) any {
	if len(b) == 0 {
		return nil
	}
	return b
}
