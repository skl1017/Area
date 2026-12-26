package service

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/apiproblem"
	"github.com/rayan-ouer/Area/backend/hook/internal/cursor"
	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
	"github.com/rayan-ouer/Area/backend/hook/internal/secret"
	"github.com/rayan-ouer/Area/backend/hook/internal/webhooksource"
)

const (
	minWebhookSecretRunes = 16
	maxWebhookNameRunes   = 128
	maxWebhookSecretRunes = 256
	customURLTokenBytes   = 32
)

// WebhookRepository is the persistence port for webhooks.
type WebhookRepository interface {
	ListByUser(ctx context.Context, userID uuid.UUID, limit int, after *cursor.WebhookListAfter) ([]domain.Webhook, error)
	GetByIDForUser(ctx context.Context, userID, webhookID uuid.UUID) (domain.Webhook, error)
	Insert(ctx context.Context, w domain.Webhook) error
	UpdateNameAndSecret(ctx context.Context, userID, webhookID uuid.UUID, name *string, updateSecret bool, secretEnc []byte) (domain.Webhook, error)
	Delete(ctx context.Context, userID, webhookID uuid.UUID) error
	ListSamples(ctx context.Context, userID, webhookID uuid.UUID) ([]domain.WebhookSample, error)
	EnabledWorkflowsUsingWebhook(ctx context.Context, webhookID uuid.UUID) ([]uuid.UUID, error)
}

// WebhookService implements /api/v1/webhooks use cases.
type WebhookService struct {
	repo     WebhookRepository
	cipher   *secret.Cipher
	origin   string
	pageSize int
}

// NewWebhookService returns a WebhookService.
func NewWebhookService(repo WebhookRepository, cipher *secret.Cipher, gatewayOrigin string) *WebhookService {
	return &WebhookService{
		repo:     repo,
		cipher:   cipher,
		origin:   strings.TrimRight(gatewayOrigin, "/"),
		pageSize: 100,
	}
}

// WebhookView is the public JSON shape of a webhook.
type WebhookView struct {
	ID             uuid.UUID  `json:"id"`
	Name           string     `json:"name"`
	Source         string     `json:"source"`
	HasSecret      bool       `json:"hasSecret"`
	HookURL        string     `json:"hookUrl"`
	CreatedAt      time.Time  `json:"createdAt"`
	LastReceivedAt *time.Time `json:"lastReceivedAt"`
}

// WebhookPage is a paginated list of webhooks.
type WebhookPage struct {
	Items      []WebhookView `json:"items"`
	NextCursor *string       `json:"nextCursor"`
}

// WebhookSampleView is one stored example payload.
type WebhookSampleView struct {
	Event      string         `json:"event"`
	Body       map[string]any `json:"body"`
	ReceivedAt time.Time      `json:"receivedAt"`
}

// WebhookSampleList wraps sample rows.
type WebhookSampleList struct {
	Items []WebhookSampleView `json:"items"`
}

// List returns a page of the user's webhooks.
func (s *WebhookService) List(ctx context.Context, userID uuid.UUID, limit int, cursorRaw string) (WebhookPage, error) {
	if limit < 1 || limit > s.pageSize {
		return WebhookPage{}, apiproblem.LimitOutOfRange()
	}
	var after *cursor.WebhookListAfter
	if cursorRaw != "" {
		pos, err := cursor.DecodeWebhookList(cursorRaw)
		if err != nil {
			return WebhookPage{}, apiproblem.InvalidCursor()
		}
		after = &pos
	}
	rows, err := s.repo.ListByUser(ctx, userID, limit+1, after)
	if err != nil {
		return WebhookPage{}, err
	}
	var next *string
	if len(rows) > limit {
		last := rows[limit-1]
		enc := cursor.EncodeWebhookList(last.CreatedAt.UTC().UnixNano(), last.ID)
		next = &enc
		rows = rows[:limit]
	}
	items := make([]WebhookView, len(rows))
	for i, w := range rows {
		items[i] = s.toView(w)
	}
	return WebhookPage{Items: items, NextCursor: next}, nil
}

// CreateInput is the body of POST /api/v1/webhooks.
type CreateInput struct {
	Name   string  `json:"name"`
	Source string  `json:"source"`
	Secret *string `json:"secret,omitempty"`
}

// Create registers a new webhook.
func (s *WebhookService) Create(ctx context.Context, userID uuid.UUID, in CreateInput) (WebhookView, error) {
	if errs := validateCreate(in); len(errs) > 0 {
		return WebhookView{}, apiproblem.ValidationFailed(errs)
	}
	id := uuid.New()
	now := time.Now().UTC()
	var secretEnc []byte
	switch in.Source {
	case "custom":
		if in.Secret != nil {
			return WebhookView{}, apiproblem.ValidationFailed([]apiproblem.Error{
				apiproblem.Field("body.secret", "VALIDATION_FAILED", "must not be set for custom webhooks; a URL token is generated automatically"),
			})
		}
		token, err := generateCustomURLToken()
		if err != nil {
			return WebhookView{}, fmt.Errorf("generate custom url token: %w", err)
		}
		secretEnc = s.cipher.Encrypt([]byte(token), id)
	default:
		if in.Secret != nil {
			secretEnc = s.cipher.Encrypt([]byte(*in.Secret), id)
		}
	}
	w := domain.Webhook{
		ID:        id,
		UserID:    userID,
		Name:      strings.TrimSpace(in.Name),
		Source:    in.Source,
		SecretEnc: secretEnc,
		CreatedAt: now,
	}
	if err := s.repo.Insert(ctx, w); err != nil {
		return WebhookView{}, err
	}
	return s.toView(w), nil
}

// UpdateInput is the body of PATCH /api/v1/webhooks/{id}.
type UpdateInput struct {
	Name   *string `json:"name,omitempty"`
	Secret *string `json:"secret,omitempty"`
}

// Update changes webhook metadata.
func (s *WebhookService) Update(ctx context.Context, userID, webhookID uuid.UUID, in UpdateInput) (WebhookView, error) {
	if in.Name == nil && in.Secret == nil {
		return WebhookView{}, apiproblem.ValidationFailed([]apiproblem.Error{
			apiproblem.Field("body", "VALIDATION_FAILED", "at least one field is required"),
		})
	}
	var namePtr *string
	if in.Name != nil {
		n := strings.TrimSpace(*in.Name)
		if n == "" || utf8.RuneCountInString(n) > maxWebhookNameRunes {
			return WebhookView{}, apiproblem.ValidationFailed([]apiproblem.Error{
				apiproblem.Field("body.name", "VALIDATION_FAILED", "must be between 1 and 128 characters"),
			})
		}
		namePtr = &n
	}
	updateSecret := false
	var secretEnc []byte
	if in.Secret != nil {
		existing, err := s.repo.GetByIDForUser(ctx, userID, webhookID)
		if errors.Is(err, repository.ErrWebhookNotFound) {
			return WebhookView{}, apiproblem.NotFound()
		}
		if err != nil {
			return WebhookView{}, err
		}
		if existing.Source == "custom" {
			return WebhookView{}, apiproblem.ValidationFailed([]apiproblem.Error{
				apiproblem.Field("body.secret", "VALIDATION_FAILED", "cannot be updated for custom webhooks; use POST /api/v1/webhooks/{webhookId}/rotate-token"),
			})
		}
		if errs := validateSecret(*in.Secret); len(errs) > 0 {
			return WebhookView{}, apiproblem.ValidationFailed(errs)
		}
		updateSecret = true
		secretEnc = s.cipher.Encrypt([]byte(*in.Secret), webhookID)
	}
	w, err := s.repo.UpdateNameAndSecret(ctx, userID, webhookID, namePtr, updateSecret, secretEnc)
	if errors.Is(err, repository.ErrWebhookNotFound) {
		return WebhookView{}, apiproblem.NotFound()
	}
	if err != nil {
		return WebhookView{}, err
	}
	return s.toView(w), nil
}

// Delete removes a webhook when no enabled workflow references it.
func (s *WebhookService) Delete(ctx context.Context, userID, webhookID uuid.UUID) error {
	if _, err := s.repo.GetByIDForUser(ctx, userID, webhookID); err != nil {
		if errors.Is(err, repository.ErrWebhookNotFound) {
			return apiproblem.NotFound()
		}
		return err
	}
	workflowIDs, err := s.repo.EnabledWorkflowsUsingWebhook(ctx, webhookID)
	if err != nil {
		return err
	}
	if len(workflowIDs) > 0 {
		ids := make([]string, len(workflowIDs))
		for i, id := range workflowIDs {
			ids[i] = id.String()
		}
		return apiproblem.WebhookInUseProblem(ids)
	}
	if err := s.repo.Delete(ctx, userID, webhookID); err != nil {
		if errors.Is(err, repository.ErrWebhookNotFound) {
			return apiproblem.NotFound()
		}
		return err
	}
	return nil
}

// ListSamples returns stored payload examples for the webhook.
func (s *WebhookService) ListSamples(ctx context.Context, userID, webhookID uuid.UUID) (WebhookSampleList, error) {
	rows, err := s.repo.ListSamples(ctx, userID, webhookID)
	if errors.Is(err, repository.ErrWebhookNotFound) {
		return WebhookSampleList{}, apiproblem.NotFound()
	}
	if err != nil {
		return WebhookSampleList{}, err
	}
	items := make([]WebhookSampleView, 0, len(rows))
	for _, row := range rows {
		var body map[string]any
		if err := json.Unmarshal(row.Body, &body); err != nil {
			return WebhookSampleList{}, fmt.Errorf("decode sample body: %w", err)
		}
		if body == nil {
			body = map[string]any{}
		}
		items = append(items, WebhookSampleView{
			Event:      row.Event,
			Body:       body,
			ReceivedAt: row.ReceivedAt,
		})
	}
	return WebhookSampleList{Items: items}, nil
}

// RotateToken replaces the URL token of a custom webhook.
func (s *WebhookService) RotateToken(ctx context.Context, userID, webhookID uuid.UUID) (WebhookView, error) {
	existing, err := s.repo.GetByIDForUser(ctx, userID, webhookID)
	if errors.Is(err, repository.ErrWebhookNotFound) {
		return WebhookView{}, apiproblem.NotFound()
	}
	if err != nil {
		return WebhookView{}, err
	}
	if existing.Source != "custom" {
		return WebhookView{}, apiproblem.ValidationFailed([]apiproblem.Error{
			apiproblem.Field("webhookId", "VALIDATION_FAILED", "token rotation is only supported for custom webhooks"),
		})
	}
	token, err := generateCustomURLToken()
	if err != nil {
		return WebhookView{}, fmt.Errorf("generate custom url token: %w", err)
	}
	secretEnc := s.cipher.Encrypt([]byte(token), webhookID)
	w, err := s.repo.UpdateNameAndSecret(ctx, userID, webhookID, nil, true, secretEnc)
	if errors.Is(err, repository.ErrWebhookNotFound) {
		return WebhookView{}, apiproblem.NotFound()
	}
	if err != nil {
		return WebhookView{}, err
	}
	return s.toView(w), nil
}

func (s *WebhookService) toView(w domain.Webhook) WebhookView {
	hookURL := s.origin + "/hooks/" + w.ID.String()
	if w.Source == "custom" && w.HasSecret() {
		if plain, err := s.cipher.Decrypt(w.SecretEnc, w.ID); err == nil {
			hookURL += "/" + string(plain)
		}
	}
	return WebhookView{
		ID:             w.ID,
		Name:           w.Name,
		Source:         w.Source,
		HasSecret:      w.HasSecret(),
		HookURL:        hookURL,
		CreatedAt:      w.CreatedAt,
		LastReceivedAt: w.LastReceivedAt,
	}
}

func generateCustomURLToken() (string, error) {
	b := make([]byte, customURLTokenBytes)
	if _, err := rand.Read(b); err != nil {
		return "", err
	}
	return base64.RawURLEncoding.EncodeToString(b), nil
}

func validateCreate(in CreateInput) []apiproblem.Error {
	var errs []apiproblem.Error
	name := strings.TrimSpace(in.Name)
	if name == "" || utf8.RuneCountInString(name) > maxWebhookNameRunes {
		errs = append(errs, apiproblem.Field("body.name", "VALIDATION_FAILED", "must be between 1 and 128 characters"))
	}
	if !webhooksource.Valid(in.Source) {
		errs = append(errs, apiproblem.Field("body.source", "VALIDATION_FAILED", "must be one of github, linear, custom"))
	}
	if in.Source == "custom" {
		if in.Secret != nil {
			errs = append(errs, apiproblem.Field("body.secret", "VALIDATION_FAILED", "must not be set for custom webhooks; a URL token is generated automatically"))
		}
	} else if in.Secret != nil {
		errs = append(errs, validateSecret(*in.Secret)...)
	}
	return errs
}

func validateSecret(secret string) []apiproblem.Error {
	n := utf8.RuneCountInString(secret)
	if n < minWebhookSecretRunes || n > maxWebhookSecretRunes {
		return []apiproblem.Error{
			apiproblem.Field("body.secret", "VALIDATION_FAILED", "must be between 16 and 256 characters"),
		}
	}
	return nil
}
