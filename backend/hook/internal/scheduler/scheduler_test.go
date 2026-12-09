package scheduler_test

import (
	"context"
	"log/slog"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/hooktest"
	"github.com/rayan-ouer/Area/backend/hook/internal/scheduler"
)

func TestTickNoDoubleClaim(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	for range 15 {
		_, err := pool.Exec(ctx, `
			INSERT INTO trigger_subscriptions (
				workflow_id, version, user_id, trigger_type, config,
				interval_sec, next_poll_at, status
			) VALUES ($1, 1, $2, 'github.issue_opened', '{}', 60, now() - interval '1 minute', 'baseline')`,
			uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()),
		)
		if err != nil {
			t.Fatal(err)
		}
	}

	run := scheduler.NewRunner(pool, slog.Default())
	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		if _, err := run.Tick(ctx); err != nil {
			t.Error(err)
		}
	}()
	go func() {
		defer wg.Done()
		if _, err := run.Tick(ctx); err != nil {
			t.Error(err)
		}
	}()
	wg.Wait()

	var outboxCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM outbox`).Scan(&outboxCount); err != nil {
		t.Fatal(err)
	}
	if outboxCount != 15 {
		t.Fatalf("outbox rows: got %d, want 15", outboxCount)
	}
}

func TestJitterWithinBounds(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	const interval = 100
	_, err := pool.Exec(ctx, `
		INSERT INTO trigger_subscriptions (
			workflow_id, version, user_id, trigger_type, config,
			interval_sec, next_poll_at, status
		) VALUES ($1, 1, $2, 'github.issue_opened', '{}', $3, now() - interval '1 minute', 'active')`,
		uuid.Must(uuid.NewV7()), uuid.Must(uuid.NewV7()), interval,
	)
	if err != nil {
		t.Fatal(err)
	}

	before := time.Now()
	run := scheduler.NewRunner(pool, slog.Default())
	if _, err := run.Tick(ctx); err != nil {
		t.Fatal(err)
	}

	var next time.Time
	if err := pool.QueryRow(ctx, `SELECT next_poll_at FROM trigger_subscriptions LIMIT 1`).Scan(&next); err != nil {
		t.Fatal(err)
	}
	notBefore := before.Add(time.Duration(interval) * time.Second)
	notAfter := before.Add(time.Duration(interval*11/10) * time.Second)
	if next.Before(notBefore) || next.After(notAfter.Add(2*time.Second)) {
		t.Fatalf("next_poll_at %v outside [%v, %v]", next, notBefore, notAfter)
	}
}
