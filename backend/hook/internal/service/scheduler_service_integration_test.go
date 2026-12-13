package service_test

import (
	"context"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/hooktest"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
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

	subRepo := repository.NewSubscriptionRepository(pool)
	outboxRepo := repository.NewOutboxRepository(pool)
	tx := repository.NewTransactor(pool)
	svc := service.NewSchedulerService(subRepo, outboxRepo, tx)

	var wg sync.WaitGroup
	wg.Add(2)
	go func() {
		defer wg.Done()
		if _, err := svc.Tick(ctx); err != nil {
			t.Error(err)
		}
	}()
	go func() {
		defer wg.Done()
		if _, err := svc.Tick(ctx); err != nil {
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
	subRepo := repository.NewSubscriptionRepository(pool)
	outboxRepo := repository.NewOutboxRepository(pool)
	tx := repository.NewTransactor(pool)
	svc := service.NewSchedulerService(subRepo, outboxRepo, tx)
	if _, err := svc.Tick(ctx); err != nil {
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

func TestInFlightPollIsNotRequeuedUntilAnswerOrTimeout(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	const interval = 60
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

	subRepo := repository.NewSubscriptionRepository(pool)
	outboxRepo := repository.NewOutboxRepository(pool)
	tx := repository.NewTransactor(pool)
	svc := service.NewSchedulerService(subRepo, outboxRepo, tx)
	if n, err := svc.Tick(ctx); err != nil || n != 1 {
		t.Fatalf("first tick: n=%d err=%v", n, err)
	}

	var expiration *int64
	var requestedAt *time.Time
	if err := pool.QueryRow(ctx, `
		SELECT o.expiration_ms, s.poll_requested_at
		FROM outbox o
		CROSS JOIN trigger_subscriptions s
	`).Scan(&expiration, &requestedAt); err != nil {
		t.Fatal(err)
	}
	if expiration == nil || *expiration != interval*1000 {
		t.Fatalf("expiration_ms: got %v, want %d", expiration, interval*1000)
	}
	if requestedAt == nil {
		t.Fatal("poll_requested_at was not set")
	}

	if _, err := pool.Exec(ctx, `UPDATE trigger_subscriptions SET next_poll_at = now() - interval '1 minute'`); err != nil {
		t.Fatal(err)
	}
	if n, err := svc.Tick(ctx); err != nil || n != 0 {
		t.Fatalf("in-flight tick: n=%d err=%v", n, err)
	}

	var subID int64
	if err := pool.QueryRow(ctx, `SELECT id FROM trigger_subscriptions`).Scan(&subID); err != nil {
		t.Fatal(err)
	}
	if err := subRepo.UpdateCursorOnly(ctx, subID, 1, "cursor-1"); err != nil {
		t.Fatal(err)
	}
	if err := pool.QueryRow(ctx, `SELECT poll_requested_at FROM trigger_subscriptions`).Scan(&requestedAt); err != nil {
		t.Fatal(err)
	}
	if requestedAt != nil {
		t.Fatal("trigger.polled left poll_requested_at set")
	}

	if _, err := pool.Exec(ctx, `UPDATE trigger_subscriptions SET next_poll_at = now() - interval '1 minute'`); err != nil {
		t.Fatal(err)
	}
	if n, err := svc.Tick(ctx); err != nil || n != 1 {
		t.Fatalf("tick after answer: n=%d err=%v", n, err)
	}

	if _, err := pool.Exec(ctx, `
		UPDATE trigger_subscriptions
		SET next_poll_at = now() - interval '1 minute',
		    poll_requested_at = now() - interval '61 seconds'`); err != nil {
		t.Fatal(err)
	}
	if n, err := svc.Tick(ctx); err != nil || n != 1 {
		t.Fatalf("tick after timeout: n=%d err=%v", n, err)
	}
}
