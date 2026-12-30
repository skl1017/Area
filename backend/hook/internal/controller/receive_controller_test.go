package controller

import (
	"bytes"
	"context"
	"crypto/hmac"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/hooktest"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
	"github.com/rayan-ouer/Area/backend/hook/internal/secret"
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

func TestReceiveWebhookHTTP_customURLToken(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	_ = hooktest.TruncateHookTables(ctx, pool)

	key, _ := secret.ParseKey("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
	cipher, _ := secret.NewCipher(key)
	repo := repository.NewWebhookRepository(pool)
	receive := service.NewWebhookReceiveService(repo, repository.NewOutboxRepository(pool), repository.NewTransactor(pool), cipher)

	webhookID := uuid.Must(uuid.NewV7())
	plain := "custom-url-token-32bytes-ok!!!!"
	_ = repo.Insert(ctx, domain.Webhook{
		ID: webhookID, UserID: uuid.New(), Name: "w", Source: "custom",
		SecretEnc: cipher.Encrypt([]byte(plain), webhookID),
		CreatedAt: time.Now().UTC(),
	})

	h := NewHTTPController("8080", map[string]Check{
		"postgres": func(context.Context) error { return nil },
	}, nil, nil, receive).Handler()

	body := []byte(`{"hello":"world"}`)
	post := func(path string) *httptest.ResponseRecorder {
		req := httptest.NewRequest(http.MethodPost, path, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		req.Header.Set("X-Area-Event", "demo")
		req.Header.Set("X-Area-Delivery", "d-1")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec
	}

	ok := post("/hooks/" + webhookID.String() + "/" + plain)
	if ok.Code != http.StatusOK {
		t.Fatalf("valid token: status %d body=%s", ok.Code, ok.Body.String())
	}

	noToken := post("/hooks/" + webhookID.String())
	if noToken.Code != http.StatusUnauthorized {
		t.Fatalf("no token: status %d", noToken.Code)
	}

	bad := post("/hooks/" + webhookID.String() + "/wrong-token-value")
	if bad.Code != http.StatusUnauthorized {
		t.Fatalf("bad token: status %d", bad.Code)
	}
	var prob struct {
		Code string `json:"code"`
	}
	if err := json.Unmarshal(bad.Body.Bytes(), &prob); err != nil || prob.Code != "WEBHOOK_UNAUTHORIZED" {
		t.Fatalf("body: %s", bad.Body.String())
	}
}

func TestReceiveWebhookHTTP_customRotateToken(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	_ = hooktest.TruncateHookTables(ctx, pool)

	key, _ := secret.ParseKey("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
	cipher, _ := secret.NewCipher(key)
	repo := repository.NewWebhookRepository(pool)
	receive := service.NewWebhookReceiveService(repo, repository.NewOutboxRepository(pool), repository.NewTransactor(pool), cipher)
	user := uuid.Must(uuid.NewV7())
	webhooks := service.NewWebhookService(repo, cipher, "http://localhost")
	h := NewHTTPController("8080", nil, stubAuth{user: user}, webhooks, receive).Handler()
	auth := "Bearer test-token"

	create := httptest.NewRecorder()
	createReq := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks", strings.NewReader(`{"name":"Zap","source":"custom"}`))
	createReq.Header.Set("Authorization", auth)
	createReq.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(create, createReq)
	if create.Code != http.StatusCreated {
		t.Fatalf("create: %d %s", create.Code, create.Body.String())
	}
	var wh struct {
		HookURL string `json:"hookUrl"`
	}
	if err := json.Unmarshal(create.Body.Bytes(), &wh); err != nil {
		t.Fatal(err)
	}
	if !strings.Contains(wh.HookURL, "/hooks/") || strings.Count(wh.HookURL, "/") < 4 {
		t.Fatalf("hookUrl: %s", wh.HookURL)
	}

	body := []byte(`{"x":1}`)
	postHook := func(hookURL string) int {
		u := strings.TrimPrefix(hookURL, "http://localhost")
		req := httptest.NewRequest(http.MethodPost, u, bytes.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		rec := httptest.NewRecorder()
		h.ServeHTTP(rec, req)
		return rec.Code
	}
	if postHook(wh.HookURL) != http.StatusOK {
		t.Fatal("first token should work")
	}

	parts := strings.Split(strings.TrimPrefix(wh.HookURL, "http://localhost/hooks/"), "/")
	webhookID := parts[0]
	rotate := httptest.NewRecorder()
	rotateReq := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks/"+webhookID+"/rotate-token", nil)
	rotateReq.Header.Set("Authorization", auth)
	h.ServeHTTP(rotate, rotateReq)
	if rotate.Code != http.StatusOK {
		t.Fatalf("rotate: %d %s", rotate.Code, rotate.Body.String())
	}
	var rotated struct {
		HookURL string `json:"hookUrl"`
	}
	if err := json.Unmarshal(rotate.Body.Bytes(), &rotated); err != nil {
		t.Fatal(err)
	}
	if rotated.HookURL == wh.HookURL {
		t.Fatal("hookUrl should change after rotation")
	}
	if postHook(wh.HookURL) != http.StatusUnauthorized {
		t.Fatal("old token should be rejected")
	}
	if postHook(rotated.HookURL) != http.StatusOK {
		t.Fatal("new token should work")
	}
}

func TestReceiveWebhookHTTP_githubHMAC(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	_ = hooktest.TruncateHookTables(ctx, pool)

	key, _ := secret.ParseKey("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
	cipher, _ := secret.NewCipher(key)
	repo := repository.NewWebhookRepository(pool)
	receive := service.NewWebhookReceiveService(repo, repository.NewOutboxRepository(pool), repository.NewTransactor(pool), cipher)

	webhookID := uuid.Must(uuid.NewV7())
	plain := "abcdefghijklmnop"
	_ = repo.Insert(ctx, domain.Webhook{
		ID: webhookID, UserID: uuid.New(), Name: "w", Source: "github",
		SecretEnc: cipher.Encrypt([]byte(plain), webhookID),
		CreatedAt: time.Now().UTC(),
	})

	h := NewHTTPController("8080", map[string]Check{
		"postgres": func(context.Context) error { return nil },
	}, nil, nil, receive).Handler()

	body := []byte(`{"hello":"world"}`)
	req := httptest.NewRequest(http.MethodPost, "/hooks/"+webhookID.String(), bytes.NewReader(body))
	req.Header.Set("Content-Type", "application/json")
	mac := hmac.New(sha256.New, []byte(plain))
	_, _ = mac.Write(body)
	req.Header.Set("X-Hub-Signature-256", "sha256="+hex.EncodeToString(mac.Sum(nil)))
	req.Header.Set("X-GitHub-Event", "issues")
	req.Header.Set("X-GitHub-Delivery", "d-1")

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)
	if rec.Code != http.StatusOK {
		t.Fatalf("status: %d body=%s", rec.Code, rec.Body.String())
	}

	withToken := httptest.NewRecorder()
	badReq := httptest.NewRequest(http.MethodPost, "/hooks/"+webhookID.String()+"/extratoken", bytes.NewReader(body))
	badReq.Header.Set("Content-Type", "application/json")
	mac2 := hmac.New(sha256.New, []byte(plain))
	_, _ = mac2.Write(body)
	badReq.Header.Set("X-Hub-Signature-256", "sha256="+hex.EncodeToString(mac2.Sum(nil)))
	h.ServeHTTP(withToken, badReq)
	if withToken.Code != http.StatusUnauthorized {
		t.Fatalf("github with url token: %d", withToken.Code)
	}
}
