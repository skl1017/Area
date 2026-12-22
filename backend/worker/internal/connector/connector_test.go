package connector

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"sync/atomic"
	"testing"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/authretry"
	"github.com/rayan-ouer/Area/backend/worker/internal/config"
)

const (
	connectionID = "0193a000-0000-7000-8000-000000000001"
	userID       = "0193a000-0000-7000-8000-000000000002"
	secret       = "dev-worker-secret" //nolint:gosec // dev secret of the fake auth-service
)

// stack fakes auth-service (token endpoint) and connector-service.
type stack struct {
	cfg        *config.ServiceClient
	tokenCalls atomic.Int32
	// status of the next connector answers; 200 returns a provider token.
	status int
}

func newStack(t *testing.T) *stack {
	t.Helper()
	s := &stack{status: http.StatusOK}
	auth := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		s.tokenCalls.Add(1)
		id, pw, _ := r.BasicAuth()
		if id != "worker" || pw != secret || r.PostFormValue("audience") != "connector-service" ||
			r.PostFormValue("scope") != "credentials:read" {
			w.Header().Set("Content-Type", "application/json")
			w.WriteHeader(http.StatusUnauthorized)
			_, _ = w.Write([]byte(`{"error":"invalid_client"}`))
			return
		}
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write([]byte(`{"access_token":"svc-jwt","token_type":"Bearer","expires_in":300}`))
	}))
	t.Cleanup(auth.Close)

	conn := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body struct {
			UserID   string `json:"userId"`
			Rejected string `json:"rejectedAccessToken"`
		}
		_ = json.NewDecoder(r.Body).Decode(&body)
		switch {
		case r.Header.Get("Authorization") != "Bearer svc-jwt":
			problem(w, http.StatusUnauthorized, "UNAUTHORIZED")
		case r.URL.Path != "/internal/connections/"+connectionID+"/access-token" || body.UserID != userID:
			problem(w, http.StatusNotFound, "NOT_FOUND")
		case s.status != http.StatusOK:
			problem(w, s.status, "SOME_CODE")
		case body.Rejected == "gho_provider":
			_, _ = w.Write([]byte(`{"accessToken":"gho_renewed","tokenType":"Bearer"}`))
		default:
			_, _ = w.Write([]byte(`{"accessToken":"gho_provider","tokenType":"Bearer"}`))
		}
	}))
	t.Cleanup(conn.Close)

	s.cfg = &config.ServiceClient{TokenURL: auth.URL + "/internal/oauth/token", ClientSecret: secret, ConnectorURL: conn.URL + "/"}
	return s
}

func problem(w http.ResponseWriter, status int, code string) {
	w.Header().Set("Content-Type", "application/problem+json")
	w.WriteHeader(status)
	_ = json.NewEncoder(w).Encode(map[string]any{"status": status, "code": code})
}

func TestAccessTokenWithServiceToken(t *testing.T) {
	s := newStack(t)
	client, err := New(s.cfg)
	if err != nil {
		t.Fatal(err)
	}
	for range 2 {
		token, err := client.AccessToken(context.Background(), connectionID, userID)
		if err != nil {
			t.Fatal(err)
		}
		if token.AccessToken != "gho_provider" || token.TokenType != "Bearer" {
			t.Fatalf("token = %+v", token)
		}
	}
	if n := s.tokenCalls.Load(); n != 1 {
		t.Errorf("service token requested %d times, want 1 (cached)", n)
	}
}

func TestRenewSendsTheRejectedToken(t *testing.T) {
	client, err := New(newStack(t).cfg)
	if err != nil {
		t.Fatal(err)
	}
	renewer, ok := client.Credentials(connectionID, userID).(authretry.Renewer)
	if !ok {
		t.Fatal("credentials must implement authretry.Renewer")
	}
	if token, err := renewer.Renew(context.Background(), "gho_provider"); err != nil || token != "gho_renewed" {
		t.Fatalf("token = %q, err = %v", token, err)
	}
}

func TestAccessTokenErrors(t *testing.T) {
	cases := []struct {
		name    string
		status  int
		connID  string
		want    error
		wantMsg string
	}{
		{name: "unknown connection", status: http.StatusOK, connID: "0193a000-0000-7000-8000-00000000ffff", want: ErrNotFound},
		{name: "paused_auth", status: http.StatusConflict, connID: connectionID, want: ErrReauthRequired},
		{name: "provider down", status: http.StatusBadGateway, connID: connectionID, wantMsg: "status 502 SOME_CODE"},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s := newStack(t)
			s.status = tc.status
			client, err := New(s.cfg)
			if err != nil {
				t.Fatal(err)
			}
			_, err = client.AccessToken(context.Background(), tc.connID, userID)
			if tc.want != nil && !errors.Is(err, tc.want) {
				t.Fatalf("err = %v, want %v", err, tc.want)
			}
			if tc.wantMsg != "" && (err == nil || !strings.Contains(err.Error(), tc.wantMsg)) {
				t.Fatalf("err = %v, want %q", err, tc.wantMsg)
			}
		})
	}
}

func TestWrongSecretIsReported(t *testing.T) {
	s := newStack(t)
	s.cfg.ClientSecret = "nope"
	client, err := New(s.cfg)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := client.AccessToken(context.Background(), connectionID, userID); err == nil ||
		!strings.Contains(err.Error(), "invalid_client") {
		t.Fatalf("err = %v, want invalid_client", err)
	}
}

func TestCredentialsFailWithoutRetry(t *testing.T) {
	s := newStack(t)
	client, err := New(s.cfg)
	if err != nil {
		t.Fatal(err)
	}
	token, err := client.Credentials(connectionID, userID).AccessToken(context.Background())
	if err != nil || token != "gho_provider" {
		t.Fatalf("token = %q, err = %v", token, err)
	}

	for status, code := range map[int]string{http.StatusConflict: "AUTH_REVOKED", http.StatusNotFound: "CONNECTION_NOT_FOUND"} {
		s.status = status
		_, err := client.Credentials(connectionID, userID).AccessToken(context.Background())
		var ne *sharednode.NodeError
		if !errors.As(err, &ne) || ne.Code != code || ne.Retryable {
			t.Errorf("status %d: err = %v, want non-retryable %s", status, err, code)
		}
	}

	s.status = http.StatusBadGateway
	if _, err := client.Credentials(connectionID, userID).AccessToken(context.Background()); !sharednode.IsRetryable(err) {
		t.Errorf("err = %v must be retryable", err)
	}
}
