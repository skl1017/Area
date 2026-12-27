package controller

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"

	"github.com/google/uuid"

	"github.com/rayan-ouer/Area/backend/hook/internal/hooktest"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
	"github.com/rayan-ouer/Area/backend/hook/internal/secret"
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

type stubAuth struct {
	user uuid.UUID
}

func (s stubAuth) UserID(context.Context, string) (uuid.UUID, error) {
	return s.user, nil
}

type recordingAuth struct {
	header string
	called bool
}

func (r *recordingAuth) UserID(_ context.Context, authorization string) (uuid.UUID, error) {
	r.called = true
	r.header = authorization
	return uuid.Nil, errors.New("stop")
}

func TestWebhookListPassesAuthorizationHeader(t *testing.T) {
	auth := &recordingAuth{}
	svc := service.NewWebhookService(nil, nil, "http://localhost")
	h := NewHTTPController("8080", nil, auth, svc, nil).Handler()

	req := httptest.NewRequest(http.MethodGet, "/api/v1/webhooks?limit=10", nil)
	req.Header.Set("Authorization", "Bearer test-token")
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, req)

	if !auth.called {
		t.Fatal("authenticated list never reached the user authenticator")
	}
	if auth.header != "Bearer test-token" {
		t.Fatalf("authenticator got %q", auth.header)
	}
	if rec.Code != http.StatusUnauthorized {
		t.Fatalf("status: %d body: %s", rec.Code, rec.Body.String())
	}
}

func TestWebhookRoutesRegister(t *testing.T) {
	svc := service.NewWebhookService(nil, nil, "http://localhost")
	h := NewHTTPController("8080", nil, stubAuth{user: uuid.New()}, svc, nil).Handler()

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health/live", nil))
	if rec.Code != http.StatusOK {
		t.Fatalf("live status: %d", rec.Code)
	}
}

func TestWebhooksAPI(t *testing.T) {
	pool := hooktest.OpenPool(t)
	ctx := context.Background()
	if err := hooktest.TruncateHookTables(ctx, pool); err != nil {
		t.Fatal(err)
	}

	key, _ := secret.ParseKey("BwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwcHBwc=")
	cipher, _ := secret.NewCipher(key)
	repo := repository.NewWebhookRepository(pool)
	userA := uuid.MustParse("0193a000-0000-7000-8000-000000000101")
	userB := uuid.MustParse("0193a000-0000-7000-8000-000000000102")
	svc := service.NewWebhookService(repo, cipher, "http://localhost")
	h := NewHTTPController("8080", nil, stubAuth{user: userA}, svc, nil).Handler()
	auth := "Bearer test-token"

	create := httptest.NewRecorder()
	req := httptest.NewRequest(http.MethodPost, "/api/v1/webhooks", strings.NewReader(`{
		"name":"GitHub prod",
		"source":"github",
		"secret":"abcdefghijklmnop"
	}`))
	req.Header.Set("Authorization", auth)
	req.Header.Set("Content-Type", "application/json")
	h.ServeHTTP(create, req)
	if create.Code != http.StatusCreated {
		t.Fatalf("create status: %d body: %s", create.Code, create.Body.String())
	}
	var created struct {
		ID        string `json:"id"`
		HasSecret bool   `json:"hasSecret"`
		HookURL   string `json:"hookUrl"`
	}
	if err := json.Unmarshal(create.Body.Bytes(), &created); err != nil {
		t.Fatal(err)
	}
	if !created.HasSecret || !strings.HasSuffix(created.HookURL, created.ID) {
		t.Fatalf("created: %+v", created)
	}

	unauth := httptest.NewRecorder()
	h.ServeHTTP(unauth, httptest.NewRequest(http.MethodGet, "/api/v1/webhooks", nil))
	if unauth.Code != http.StatusUnauthorized {
		t.Fatalf("unauth status: %d", unauth.Code)
	}

	list := httptest.NewRecorder()
	listReq := httptest.NewRequest(http.MethodGet, "/api/v1/webhooks", nil)
	listReq.Header.Set("Authorization", auth)
	h.ServeHTTP(list, listReq)
	if list.Code != http.StatusOK {
		t.Fatalf("list status: %d body: %s", list.Code, list.Body.String())
	}

	other := NewHTTPController("8080", nil, stubAuth{user: userB}, svc, nil).Handler()
	notFound := httptest.NewRecorder()
	nfReq := httptest.NewRequest(http.MethodGet, "/api/v1/webhooks/"+created.ID+"/samples", nil)
	nfReq.Header.Set("Authorization", "Bearer other")
	other.ServeHTTP(notFound, nfReq)
	if notFound.Code != http.StatusNotFound {
		t.Fatalf("other user samples status: %d body: %s", notFound.Code, notFound.Body.String())
	}
}
