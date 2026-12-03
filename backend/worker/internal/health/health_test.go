package health_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"testing"

	"github.com/rayan-ouer/Area/backend/worker/internal/health"
)

func get(t *testing.T, h http.Handler, path string) (int, map[string]any) {
	t.Helper()
	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, path, nil))
	var body map[string]any
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatalf("GET %s: invalid JSON body %q: %v", path, rec.Body.String(), err)
	}
	return rec.Code, body
}

func TestLive(t *testing.T) {
	code, body := get(t, health.Handler(nil), "/health/live")
	if code != http.StatusOK || body["status"] != "ok" {
		t.Fatalf("GET /health/live = %d %v, want 200 status=ok", code, body)
	}
}

func TestReady(t *testing.T) {
	ok := func(context.Context) error { return nil }
	down := func(context.Context) error { return errors.New("connection refused") }

	tests := []struct {
		name   string
		checks map[string]health.Check
		code   int
		status string
	}{
		{"all checks pass", map[string]health.Check{"postgres": ok, "rabbitmq": ok}, http.StatusOK, "ok"},
		{"one check fails", map[string]health.Check{"postgres": ok, "rabbitmq": down}, http.StatusServiceUnavailable, "error"},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			code, body := get(t, health.Handler(tt.checks), "/health/ready")
			if code != tt.code || body["status"] != tt.status {
				t.Fatalf("GET /health/ready = %d %v, want %d status=%s", code, body, tt.code, tt.status)
			}
		})
	}
}
