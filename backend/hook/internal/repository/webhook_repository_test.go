package repository_test

import (
	"context"
	"encoding/json"
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/hooktest"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
)

func TestWebhookRepository_roundTrip(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}
	repo := repository.NewWebhookRepository(pool)
	user := uuid.New()
	id := uuid.New()
	now := time.Now().UTC().Truncate(time.Microsecond)
	secret := []byte{1, 2, 3}
	if err := repo.Insert(ctx, domain.Webhook{
		ID: id, UserID: user, Name: "test", Source: "custom",
		SecretEnc: secret, CreatedAt: now,
	}); err != nil {
		t.Fatal(err)
	}
	got, err := repo.GetByIDForUser(ctx, user, id)
	if err != nil {
		t.Fatal(err)
	}
	if !got.HasSecret() || got.Name != "test" {
		t.Fatalf("got %+v", got)
	}
	if _, err := repo.GetByIDForUser(ctx, uuid.New(), id); !errors.Is(err, repository.ErrWebhookNotFound) {
		t.Fatalf("want not found, got %v", err)
	}
}

func TestWebhookRepository_samplesAndWorkflowGuard(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}
	repo := repository.NewWebhookRepository(pool)
	user := uuid.New()
	id := uuid.New()
	if err := repo.Insert(ctx, domain.Webhook{
		ID: id, UserID: user, Name: "w", Source: "github", CreatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatal(err)
	}
	body, _ := json.Marshal(map[string]any{"issue": map[string]any{"title": "hello"}})
	if _, err := pool.Exec(ctx, `
		INSERT INTO webhook_samples (webhook_id, event, body, received_at)
		VALUES ($1, 'issues', $2, now())`, id, body); err != nil {
		t.Fatal(err)
	}
	samples, err := repo.ListSamples(ctx, user, id)
	if err != nil || len(samples) != 1 || samples[0].Event != "issues" {
		t.Fatalf("samples: %+v err=%v", samples, err)
	}
	wf := uuid.New()
	if err := insertWebhookSubscription(ctx, pool, wf, user, id); err != nil {
		t.Fatal(err)
	}
	ids, err := repo.EnabledWorkflowsUsingWebhook(ctx, id)
	if err != nil || len(ids) != 1 || ids[0] != wf {
		t.Fatalf("workflows: %+v err=%v", ids, err)
	}
}

func insertWebhookSubscription(ctx context.Context, pool *pgxpool.Pool, workflowID, userID, webhookID uuid.UUID) error {
	cfg := map[string]string{"webhookId": webhookID.String()}
	raw, _ := json.Marshal(cfg)
	_, err := pool.Exec(ctx, `
		INSERT INTO trigger_subscriptions (
			workflow_id, version, user_id, trigger_type, config, mode, interval_sec, next_poll_at, status
		) VALUES ($1, 1, $2, 'webhook.received', $3, 'webhook', 60, now(), 'active')`,
		workflowID, userID, raw,
	)
	return err
}
