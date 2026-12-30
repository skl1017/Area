// Package hooktest shares helpers for integration tests against hook_db.
package hooktest

import (
	"context"
	"os"
	"testing"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rayan-ouer/Area/backend/hook/internal/db"
)

// OpenPool returns a migrated pool or skips when DATABASE_URL is unset.
func OpenPool(t *testing.T) *pgxpool.Pool {
	t.Helper()
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		t.Skip("DATABASE_URL not set")
	}
	ctx := context.Background()
	pool, err := db.New(ctx, url)
	if err != nil {
		t.Fatalf("connect: %v", err)
	}
	if err := db.Migrate(ctx, pool); err != nil {
		pool.Close()
		t.Fatalf("migrate: %v", err)
	}
	t.Cleanup(pool.Close)
	return pool
}

// TruncateHookTables clears hook tables between tests.
func TruncateHookTables(ctx context.Context, pool *pgxpool.Pool) error {
	_, err := pool.Exec(ctx, `
		TRUNCATE webhook_samples, webhooks, outbox, seen_events, trigger_subscriptions, workflow_trigger_guard RESTART IDENTITY CASCADE`)
	return err
}
