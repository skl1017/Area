package controller

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"
)

const healthCheckTimeout = 2 * time.Second

// Check reports whether one dependency is reachable.
type Check func(ctx context.Context) error

// HealthController serves liveness and readiness endpoints.
type HealthController struct {
	addr   string
	checks map[string]Check
}

// NewHealthController returns a HealthController.
func NewHealthController(port string, checks map[string]Check) *HealthController {
	return &HealthController{
		addr:   "0.0.0.0:" + port,
		checks: checks,
	}
}

// Addr returns the listen address.
func (c *HealthController) Addr() string {
	return c.addr
}

// Handler returns the HTTP handler for health routes.
func (c *HealthController) Handler() http.Handler {
	mux := http.NewServeMux()
	mux.HandleFunc("GET /health/live", func(w http.ResponseWriter, _ *http.Request) {
		writeHealthJSON(w, http.StatusOK, map[string]any{"status": "ok"})
	})
	mux.HandleFunc("GET /health/ready", func(w http.ResponseWriter, r *http.Request) {
		results := runHealthChecks(r.Context(), c.checks)
		status, code := "ok", http.StatusOK
		for _, res := range results {
			if res != "ok" {
				status, code = "error", http.StatusServiceUnavailable
				break
			}
		}
		writeHealthJSON(w, code, map[string]any{"status": status, "checks": results})
	})
	return mux
}

// Run listens until ctx is cancelled, then shuts down gracefully.
func (c *HealthController) Run(ctx context.Context) error {
	srv := &http.Server{
		Addr:              c.addr,
		Handler:           c.Handler(),
		ReadHeaderTimeout: 5 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() { errCh <- srv.ListenAndServe() }()

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}

	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func runHealthChecks(ctx context.Context, checks map[string]Check) map[string]string {
	results := make(map[string]string, len(checks))
	var mu sync.Mutex
	var wg sync.WaitGroup
	for name, check := range checks {
		wg.Add(1)
		go func(name string, check Check) {
			defer wg.Done()
			cctx, cancel := context.WithTimeout(ctx, healthCheckTimeout)
			defer cancel()
			res := "ok"
			if err := check(cctx); err != nil {
				res = "error: " + shortenHealthErr(err.Error())
			}
			mu.Lock()
			results[name] = res
			mu.Unlock()
		}(name, check)
	}
	wg.Wait()
	return results
}

func shortenHealthErr(s string) string {
	s = strings.ReplaceAll(s, "\n", " ")
	if len(s) > 120 {
		return s[:120]
	}
	return s
}

func writeHealthJSON(w http.ResponseWriter, code int, v any) {
	w.Header().Set("Content-Type", "application/json")
	w.WriteHeader(code)
	_ = json.NewEncoder(w).Encode(v)
}