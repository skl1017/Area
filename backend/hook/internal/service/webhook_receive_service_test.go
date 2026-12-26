package service_test

import (
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rayan-ouer/Area/backend/hook/internal/apiproblem"
	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/hooktest"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
	"github.com/rayan-ouer/Area/backend/hook/internal/secret"
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

func TestWebhookReceive_signedEnqueuesOutbox(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	key, _ := secret.ParseKey("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
	cipher, _ := secret.NewCipher(key)
	repo := repository.NewWebhookRepository(pool)
	outbox := repository.NewOutboxRepository(pool)
	tx := repository.NewTransactor(pool)
	svc := service.NewWebhookReceiveService(repo, outbox, tx, cipher)

	user := uuid.Must(uuid.NewV7())
	userB := uuid.Must(uuid.NewV7())
	webhookID := uuid.Must(uuid.NewV7())
	plainSecret := "abcdefghijklmnop"
	wfOwner := uuid.Must(uuid.NewV7())
	wfOther := uuid.Must(uuid.NewV7())

	if err := repo.Insert(ctx, domain.Webhook{
		ID: webhookID, UserID: user, Name: "gh", Source: "github",
		SecretEnc: cipher.Encrypt([]byte(plainSecret), webhookID),
		CreatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatal(err)
	}
	cfg, _ := json.Marshal(map[string]string{"webhookId": webhookID.String()})
	insertSub(t, ctx, pool, wfOwner, user, cfg)
	insertSub(t, ctx, pool, wfOther, userB, cfg)

	body := []byte(`{"action":"opened","issue":{"title":"bug"}}`)
	hdr := signedGitHubHeaders(plainSecret, body, "issues", "del-100")

	result, err := svc.Receive(ctx, service.ReceiveRequest{
		WebhookID:   webhookID,
		ContentType: "application/json",
		Headers:     hdr,
		RawBody:     body,
	})
	if err != nil {
		t.Fatal(err)
	}
	if result.Ignored {
		t.Fatal("should not ignore")
	}

	var outboxCount int
	if err := pool.QueryRow(ctx, `SELECT count(*) FROM outbox`).Scan(&outboxCount); err != nil {
		t.Fatal(err)
	}
	if outboxCount != 1 {
		t.Fatalf("outbox rows: %d", outboxCount)
	}
	var rk string
	if err := pool.QueryRow(ctx, `SELECT routing_key FROM outbox LIMIT 1`).Scan(&rk); err != nil {
		t.Fatal(err)
	}
	if rk != messaging.RKTriggerWebhook {
		t.Fatalf("routing key: %s", rk)
	}

	samples, err := repo.ListSamples(ctx, user, webhookID)
	if err != nil || len(samples) != 1 || samples[0].Event != "issues" {
		t.Fatalf("samples: %+v err=%v", samples, err)
	}
}

func TestWebhookReceive_customURLToken(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	_ = hooktest.TruncateHookTables(ctx, pool)

	key, _ := secret.ParseKey("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
	cipher, _ := secret.NewCipher(key)
	repo := repository.NewWebhookRepository(pool)
	outbox := repository.NewOutboxRepository(pool)
	tx := repository.NewTransactor(pool)
	svc := service.NewWebhookReceiveService(repo, outbox, tx, cipher)

	webhookID := uuid.Must(uuid.NewV7())
	token := "zapier-style-secret-token!!!!!"
	if err := repo.Insert(ctx, domain.Webhook{
		ID: webhookID, UserID: uuid.New(), Name: "custom", Source: "custom",
		SecretEnc: cipher.Encrypt([]byte(token), webhookID),
		CreatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatal(err)
	}

	body := []byte(`{"ok":true}`)
	_, err := svc.Receive(ctx, service.ReceiveRequest{
		WebhookID:   webhookID,
		ContentType: "application/json",
		Headers:     http.Header{},
		RawBody:     body,
		URLToken:    token,
	})
	if err != nil {
		t.Fatal(err)
	}
	_, err = svc.Receive(ctx, service.ReceiveRequest{
		WebhookID: webhookID, ContentType: "application/json", Headers: http.Header{},
		RawBody: body, URLToken: "",
	})
	var prob *apiproblem.Problem
	if !errors.As(err, &prob) || prob.Code != "WEBHOOK_UNAUTHORIZED" {
		t.Fatalf("missing token: %v", err)
	}
}

func TestWebhookReceive_unauthorizedNoOutbox(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	_ = hooktest.TruncateHookTables(ctx, pool)

	key, _ := secret.ParseKey("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
	cipher, _ := secret.NewCipher(key)
	repo := repository.NewWebhookRepository(pool)
	svc := service.NewWebhookReceiveService(repo, repository.NewOutboxRepository(pool), repository.NewTransactor(pool), cipher)

	webhookID := uuid.Must(uuid.NewV7())
	user := uuid.Must(uuid.NewV7())
	if err := repo.Insert(ctx, domain.Webhook{
		ID: webhookID, UserID: user, Name: "gh", Source: "github",
		SecretEnc: cipher.Encrypt([]byte("abcdefghijklmnop"), webhookID),
		CreatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatal(err)
	}

	_, err := svc.Receive(ctx, service.ReceiveRequest{
		WebhookID:   webhookID,
		ContentType: "application/json",
		Headers:     http.Header{},
		RawBody:     []byte(`{}`),
	})
	var prob *apiproblem.Problem
	if !errors.As(err, &prob) || prob.Code != "WEBHOOK_UNAUTHORIZED" {
		t.Fatalf("want unauthorized, got %v", err)
	}

	var n int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM outbox`).Scan(&n)
	if n != 0 {
		t.Fatalf("outbox should be empty, got %d", n)
	}
}

func TestWebhookReceive_githubPing(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	_ = hooktest.TruncateHookTables(ctx, pool)

	key, _ := secret.ParseKey("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
	cipher, _ := secret.NewCipher(key)
	repo := repository.NewWebhookRepository(pool)
	svc := service.NewWebhookReceiveService(repo, repository.NewOutboxRepository(pool), repository.NewTransactor(pool), cipher)

	webhookID := uuid.Must(uuid.NewV7())
	secretPlain := "abcdefghijklmnop"
	if err := repo.Insert(ctx, domain.Webhook{
		ID: webhookID, UserID: uuid.New(), Name: "gh", Source: "github",
		SecretEnc: cipher.Encrypt([]byte(secretPlain), webhookID),
		CreatedAt: time.Now().UTC(),
	}); err != nil {
		t.Fatal(err)
	}
	body := []byte(`{"zen":"keep it logical"}`)
	hdr := signedGitHubHeaders(secretPlain, body, "ping", "ping-del")

	res, err := svc.Receive(ctx, service.ReceiveRequest{
		WebhookID: webhookID, ContentType: "application/json", Headers: hdr, RawBody: body,
	})
	if err != nil || !res.Ignored {
		t.Fatalf("ping: res=%+v err=%v", res, err)
	}
	var samples int
	_ = pool.QueryRow(ctx, `SELECT count(*) FROM webhook_samples WHERE webhook_id = $1`, webhookID).Scan(&samples)
	if samples != 0 {
		t.Fatalf("samples: %d", samples)
	}
}

func signedGitHubHeaders(secret string, body []byte, event, delivery string) http.Header {
	hdr := http.Header{}
	mac := hmac.New(sha256.New, []byte(secret))
	_, _ = mac.Write(body)
	hdr.Set("X-Hub-Signature-256", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	hdr.Set("X-GitHub-Event", event)
	hdr.Set("X-GitHub-Delivery", delivery)
	return hdr
}

func insertSub(t *testing.T, ctx context.Context, pool *pgxpool.Pool, wf, user uuid.UUID, cfg []byte) {
	t.Helper()
	_, err := pool.Exec(ctx, `
		INSERT INTO trigger_subscriptions (
			workflow_id, version, user_id, trigger_type, config, mode, interval_sec, next_poll_at, status
		) VALUES ($1, 1, $2, 'webhook.received', $3, 'webhook', 60, now(), 'active')`,
		wf, user, cfg,
	)
	if err != nil {
		t.Fatal(err)
	}
}
