package db

import (
	"context"
	"os"
	"testing"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3/lock"
)

func TestMigrate_blocksWhileGooseSessionLockHeld(t *testing.T) {
	url := os.Getenv("DATABASE_URL")
	if url == "" {
		t.Skip("DATABASE_URL not set")
	}

	ctx := context.Background()
	pool, err := pgxpool.New(ctx, url)
	if err != nil {
		t.Fatalf("pool: %v", err)
	}
	t.Cleanup(pool.Close)
	t.Cleanup(func() {
		cleanupCtx, cancel := context.WithTimeout(context.Background(), 30*time.Second)
		defer cancel()
		if err := Migrate(cleanupCtx, pool); err != nil {
			t.Errorf("restore migrations: %v", err)
		}
	})

	// Up locks only when a migration is pending. An up-to-date database returns
	// before the session lock, so roll back first.
	if err := Migrate(ctx, pool); err != nil {
		t.Fatalf("baseline migrate: %v", err)
	}
	if err := downTo(ctx, pool, 0); err != nil {
		t.Fatalf("down: %v", err)
	}

	sessionLocker, err := lock.NewPostgresSessionLocker()
	if err != nil {
		t.Fatalf("locker: %v", err)
	}

	sqlDB := stdlib.OpenDBFromPool(pool)
	t.Cleanup(func() { _ = sqlDB.Close() })

	conn, err := sqlDB.Conn(ctx)
	if err != nil {
		t.Fatalf("conn: %v", err)
	}
	t.Cleanup(func() { _ = conn.Close() })

	if err := sessionLocker.SessionLock(ctx, conn); err != nil {
		t.Fatalf("session lock: %v", err)
	}
	t.Cleanup(func() {
		unlockCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		_ = sessionLocker.SessionUnlock(unlockCtx, conn)
	})

	lockCtx, cancel := context.WithTimeout(ctx, 300*time.Millisecond)
	defer cancel()
	err = Migrate(lockCtx, pool)
	if err == nil {
		t.Fatal("Migrate returned while another session held the Goose advisory lock")
	}

	unlockCtx, cancelUnlock := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancelUnlock()
	if err := sessionLocker.SessionUnlock(unlockCtx, conn); err != nil {
		t.Fatalf("session unlock: %v", err)
	}

	if err := Migrate(ctx, pool); err != nil {
		t.Fatalf("migrate after unlock: %v", err)
	}
}
