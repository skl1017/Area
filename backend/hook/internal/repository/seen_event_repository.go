package repository

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

// SeenEventRepository persists deduplication keys per subscription.
type SeenEventRepository struct {
	pool *pgxpool.Pool
}

// NewSeenEventRepository returns a SeenEventRepository.
func NewSeenEventRepository(pool *pgxpool.Pool) *SeenEventRepository {
	return &SeenEventRepository{pool: pool}
}

// MarkSeen inserts keys and returns those that were not already seen.
func (r *SeenEventRepository) MarkSeen(ctx context.Context, subscriptionID int64, keys []string) ([]string, error) {
	if len(keys) == 0 {
		return nil, nil
	}
	rows, err := querier(ctx, r.pool).Query(ctx, `
		INSERT INTO seen_events (subscription_id, event_key)
		SELECT $1, unnest($2::text[])
		ON CONFLICT DO NOTHING
		RETURNING event_key`, subscriptionID, keys)
	if err != nil {
		return nil, err
	}
	defer rows.Close()

	var inserted []string
	for rows.Next() {
		var key string
		if err := rows.Scan(&key); err != nil {
			return nil, err
		}
		inserted = append(inserted, key)
	}
	return inserted, rows.Err()
}
