package controller

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestHealthLiveAndDocs(t *testing.T) {
	h := NewHTTPController("8080", map[string]Check{
		"postgres": func(context.Context) error { return nil },
	}, nil, nil, nil).Handler()

	live := httptest.NewRecorder()
	h.ServeHTTP(live, httptest.NewRequest(http.MethodGet, "/health/live", nil))
	if live.Code != http.StatusOK {
		t.Fatalf("live status: %d", live.Code)
	}
	if strings.Contains(live.Body.String(), "$schema") {
		t.Fatalf("live body includes $schema: %s", live.Body.String())
	}
	var body struct {
		Status string `json:"status"`
	}
	if err := json.Unmarshal(live.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Status != "ok" {
		t.Fatalf("status: %q", body.Status)
	}

	spec := httptest.NewRecorder()
	h.ServeHTTP(spec, httptest.NewRequest(http.MethodGet, "/openapi.json", nil))
	if spec.Code != http.StatusOK {
		t.Fatalf("spec status: %d body: %s", spec.Code, spec.Body.String())
	}
	raw := spec.Body.String()
	for _, want := range []string{"/health/live", "/health/ready", "\"503\""} {
		if !strings.Contains(raw, want) {
			t.Fatalf("spec missing %s", want)
		}
	}

	docs := httptest.NewRecorder()
	h.ServeHTTP(docs, httptest.NewRequest(http.MethodGet, "/docs", nil))
	if docs.Code != http.StatusOK {
		t.Fatalf("docs status: %d", docs.Code)
	}
}

func TestHealthReadyUnavailable(t *testing.T) {
	h := NewHTTPController("8080", map[string]Check{
		"rabbitmq": func(context.Context) error { return errors.New("dial failed") },
	}, nil, nil, nil).Handler()

	rec := httptest.NewRecorder()
	h.ServeHTTP(rec, httptest.NewRequest(http.MethodGet, "/health/ready", nil))
	if rec.Code != http.StatusServiceUnavailable {
		t.Fatalf("status: %d body: %s", rec.Code, rec.Body.String())
	}
	var body struct {
		Status string            `json:"status"`
		Checks map[string]string `json:"checks"`
	}
	if err := json.Unmarshal(rec.Body.Bytes(), &body); err != nil {
		t.Fatal(err)
	}
	if body.Status != "error" || !strings.HasPrefix(body.Checks["rabbitmq"], "error:") {
		t.Fatalf("body: %+v", body)
	}
}
