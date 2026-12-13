package db

import (
	"context"
	"database/sql"
	"embed"
	"fmt"
	"io/fs"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/jackc/pgx/v5/stdlib"
	"github.com/pressly/goose/v3"
	"github.com/pressly/goose/v3/lock"
)

//go:embed migrations/*.sql
var migrationFS embed.FS

// Migrate applies embedded SQL migrations via Goose (versions in goose_db_version).
// Concurrent replicas serialize on PostgreSQL session advisory locks when Up runs.
// Goose skips the lock when nothing is pending: HasPending does not take it.
func Migrate(ctx context.Context, pool *pgxpool.Pool) error {
	provider, sqlDB, err := newProvider(pool)
	if err != nil {
		return err
	}
	defer func() { _ = sqlDB.Close() }()

	if _, err := provider.Up(ctx); err != nil {
		return fmt.Errorf("goose up: %w", err)
	}
	return nil
}

func newProvider(pool *pgxpool.Pool) (*goose.Provider, *sql.DB, error) {
	sub, err := fs.Sub(migrationFS, "migrations")
	if err != nil {
		return nil, nil, fmt.Errorf("migrations fs: %w", err)
	}

	sqlDB := stdlib.OpenDBFromPool(pool)
	sessionLocker, err := lock.NewPostgresSessionLocker()
	if err != nil {
		_ = sqlDB.Close()
		return nil, nil, fmt.Errorf("migration locker: %w", err)
	}

	provider, err := goose.NewProvider(
		goose.DialectPostgres,
		sqlDB,
		sub,
		goose.WithSessionLocker(sessionLocker),
	)
	if err != nil {
		_ = sqlDB.Close()
		return nil, nil, fmt.Errorf("goose provider: %w", err)
	}
	return provider, sqlDB, nil
}

// downTo rolls migrations back to version, exclusive. Tests use it to leave a pending migration
// so the next Up must take the session lock.
func downTo(ctx context.Context, pool *pgxpool.Pool, version int64) error {
	provider, sqlDB, err := newProvider(pool)
	if err != nil {
		return err
	}
	defer func() { _ = sqlDB.Close() }()

	if _, err := provider.DownTo(ctx, version); err != nil {
		return fmt.Errorf("goose down to %d: %w", version, err)
	}
	return nil
}
