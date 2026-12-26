package service

import (
	"context"
	"errors"
	"mime"
	"net/http"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgconn"

	"github.com/rayan-ouer/Area/backend/hook/internal/apiproblem"
	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
	"github.com/rayan-ouer/Area/backend/hook/internal/secret"
	"github.com/rayan-ouer/Area/backend/hook/internal/webhooksource"
)

const (
	maxWebhookBodyBytes = 1 << 20
	headerAreaEvent     = "X-Area-Event"
	headerAreaDelivery  = "X-Area-Delivery"
)

// WebhookIntakeRepository loads webhooks and persists verified deliveries.
type WebhookIntakeRepository interface {
	GetByID(ctx context.Context, webhookID uuid.UUID) (domain.Webhook, error)
	RecordReception(ctx context.Context, webhookID uuid.UUID, event string, body []byte, receivedAt time.Time) error
	ActiveWebhookSubscriptions(ctx context.Context, webhookID, ownerID uuid.UUID) ([]domain.WebhookLinkedSubscription, error)
}

// WebhookReceiveService handles POST /hooks/{webhookId}.
type WebhookReceiveService struct {
	repo   WebhookIntakeRepository
	outbox OutboxRepository
	tx     Transactor
	cipher *secret.Cipher
	now    func() time.Time
}

// NewWebhookReceiveService returns a WebhookReceiveService.
func NewWebhookReceiveService(repo WebhookIntakeRepository, outbox OutboxRepository, tx Transactor, cipher *secret.Cipher) *WebhookReceiveService {
	return &WebhookReceiveService{
		repo:   repo,
		outbox: outbox,
		tx:     tx,
		cipher: cipher,
		now:    time.Now,
	}
}

// ReceiveRequest is one inbound provider callback.
type ReceiveRequest struct {
	WebhookID   uuid.UUID
	ContentType string
	Headers     http.Header
	RawBody     []byte
	URLToken    string
}

// ReceiveResult reports whether the call was acknowledged without persistence.
type ReceiveResult struct {
	Ignored bool
}

// Receive verifies the signature and, when applicable, stores samples and outbox jobs.
func (s *WebhookReceiveService) Receive(ctx context.Context, req ReceiveRequest) (ReceiveResult, error) {
	if len(req.RawBody) > maxWebhookBodyBytes {
		return ReceiveResult{}, apiproblem.PayloadTooLarge()
	}
	if !jsonContentType(req.ContentType) {
		return ReceiveResult{}, apiproblem.UnsupportedMediaType()
	}

	webhook, err := s.repo.GetByID(ctx, req.WebhookID)
	if errors.Is(err, repository.ErrWebhookNotFound) {
		return ReceiveResult{}, apiproblem.NotFound()
	}
	if err != nil {
		return ReceiveResult{}, mapReceiveDBError(err)
	}

	if !webhook.HasSecret() {
		return ReceiveResult{}, apiproblem.WebhookUnauthorized()
	}

	src, ok := webhooksource.Lookup(webhook.Source)
	if !ok {
		return ReceiveResult{}, apiproblem.WebhookUnauthorized()
	}

	plain, err := s.cipher.Decrypt(webhook.SecretEnc, webhook.ID)
	if err != nil {
		return ReceiveResult{}, apiproblem.WebhookUnauthorized()
	}
	if err := src.Verify(webhooksource.VerifyInput{
		Headers:  req.Headers,
		RawBody:  req.RawBody,
		URLToken: req.URLToken,
		Secret:   string(plain),
	}); err != nil {
		return ReceiveResult{}, apiproblem.WebhookUnauthorized()
	}

	event, deliveryID, ignore := src.ParseMeta(req.Headers, req.RawBody)
	if ignore {
		return ReceiveResult{Ignored: true}, nil
	}
	if deliveryID == "" {
		id, err := uuid.NewV7()
		if err != nil {
			return ReceiveResult{}, err
		}
		deliveryID = id.String()
	}
	if event == "" {
		event = "default"
	}

	normalized := map[string]string{
		headerAreaEvent:    event,
		headerAreaDelivery: deliveryID,
	}
	receivedAt := s.now().UTC()

	err = s.tx.InTx(ctx, func(ctx context.Context) error {
		if err := s.repo.RecordReception(ctx, webhook.ID, event, req.RawBody, receivedAt); err != nil {
			return err
		}
		subs, err := s.repo.ActiveWebhookSubscriptions(ctx, webhook.ID, webhook.UserID)
		if err != nil {
			return err
		}
		for _, sub := range subs {
			payload, err := messaging.NewTriggerWebhookEnvelope(
				sub.ID, sub.Version, sub.UserID.String(), sub.TriggerType, sub.Config, normalized, req.RawBody,
			)
			if err != nil {
				return err
			}
			if err := s.outbox.Insert(ctx, domain.NewOutboxInsert{
				Exchange:   messaging.ExchangeJobs,
				RoutingKey: messaging.RKTriggerWebhook,
				Payload:    payload,
			}); err != nil {
				return err
			}
		}
		return nil
	})
	if err != nil {
		return ReceiveResult{}, mapReceiveDBError(err)
	}
	return ReceiveResult{}, nil
}

func jsonContentType(contentType string) bool {
	if contentType == "" {
		return false
	}
	mediaType, _, err := mime.ParseMediaType(contentType)
	return err == nil && mediaType == "application/json"
}

func mapReceiveDBError(err error) error {
	var pgErr *pgconn.PgError
	if errors.As(err, &pgErr) {
		return apiproblem.ServiceUnavailable(pgErr.Message)
	}
	if isDBUnavailable(err) {
		return apiproblem.ServiceUnavailable("database unreachable")
	}
	return err
}

func isDBUnavailable(err error) bool {
	if err == nil {
		return false
	}
	msg := err.Error()
	return errors.Is(err, context.DeadlineExceeded) ||
		errors.Is(err, context.Canceled) ||
		strings.Contains(msg, "connection refused") ||
		strings.Contains(msg, "connection reset") ||
		strings.Contains(msg, "no connection") ||
		strings.Contains(msg, "failed to connect")
}

// MaxWebhookBodyBytes is the largest accepted POST /hooks body.
func MaxWebhookBodyBytes() int64 {
	return maxWebhookBodyBytes
}
