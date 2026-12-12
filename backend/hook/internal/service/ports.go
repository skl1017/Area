// Package service holds hook-service use cases.
package service

import (
	"context"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
)

// SubscriptionRepository persists trigger subscriptions.
type SubscriptionRepository interface {
	UpsertActivated(ctx context.Context, act domain.Activation) error
	DeleteByWorkflow(ctx context.Context, workflowID uuid.UUID) error
	GetByID(ctx context.Context, id int64) (*domain.Subscription, error)
	ClaimDue(ctx context.Context, limit int) ([]domain.ClaimedSubscription, error)
	CompleteBaseline(ctx context.Context, subscriptionID int64, cursor string, eventKeys []string) error
	UpdateCursorOnly(ctx context.Context, subscriptionID int64, cursor string) error
}

// OutboxRepository persists the transactional outbox.
type OutboxRepository interface {
	Insert(ctx context.Context, row domain.NewOutboxInsert) error
	LockPending(ctx context.Context, limit int) ([]domain.OutboxMessage, error)
	MarkSent(ctx context.Context, ids []int64) error
}

// Transactor runs work inside a database transaction.
type Transactor interface {
	InTx(ctx context.Context, fn func(ctx context.Context) error) error
}

// Publisher sends confirmed messages to RabbitMQ.
type Publisher interface {
	PublishConfirmed(ctx context.Context, messages []domain.OutboxMessage) error
}
