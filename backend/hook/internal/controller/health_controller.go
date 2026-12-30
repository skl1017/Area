package controller

import (
	"context"
	"errors"
	"net/http"
	"strings"
	"sync"
	"time"

	"github.com/danielgtaylor/huma/v2"
	"github.com/danielgtaylor/huma/v2/adapters/humago"

	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

const healthCheckTimeout = 2 * time.Second

// Check reports whether one dependency is reachable.
type Check func(ctx context.Context) error

// HTTPController serves health, OpenAPI UI, and public hook-service routes.
type HTTPController struct {
	addr     string
	checks   map[string]Check
	webhooks *service.WebhookService
	receive  *ReceiveHandler
	userAuth UserAuthenticator
}

// NewHTTPController returns an HTTPController.
func NewHTTPController(
	port string,
	checks map[string]Check,
	userAuth UserAuthenticator,
	webhooks *service.WebhookService,
	receive *service.WebhookReceiveService,
) *HTTPController {
	var recv *ReceiveHandler
	if receive != nil {
		recv = NewReceiveHandler(receive)
	}
	return &HTTPController{
		addr:     "0.0.0.0:" + port,
		checks:   checks,
		userAuth: userAuth,
		webhooks: webhooks,
		receive:  recv,
	}
}

// Addr returns the listen address.
func (c *HTTPController) Addr() string {
	return c.addr
}

type liveBody struct {
	Status string `json:"status" enum:"ok" doc:"ok when the process answers."`
}

type liveOutput struct {
	Body liveBody
}

type readyBody struct {
	Status string            `json:"status" enum:"ok,error"`
	Checks map[string]string `json:"checks" doc:"One entry per dependency. ok, or error and a short reason."`
}

type readyOutput struct {
	Status int `json:"-"`
	Body   readyBody
}

// Handler returns the HTTP handler for health routes and the generated OpenAPI UI.
// Spec: GET /openapi.json. UI: GET /docs.
func (c *HTTPController) Handler() http.Handler {
	mux := http.NewServeMux()
	cfg := huma.DefaultConfig("AREA hook-service", "0.1.0")
	cfg.Info.Description = "Polling scheduler, webhook management, and provider intake."
	// Keep the JSON body exactly {status} / {status, checks}, without huma's $schema field.
	cfg.CreateHooks = nil
	api := humago.New(mux, cfg)
	components := api.OpenAPI().Components
	if components.SecuritySchemes == nil {
		components.SecuritySchemes = map[string]*huma.SecurityScheme{}
	}
	components.SecuritySchemes["bearerAuth"] = &huma.SecurityScheme{
		Type:         "http",
		Scheme:       "bearer",
		BearerFormat: "JWT",
	}

	huma.Register(api, huma.Operation{
		OperationID: "healthLive",
		Method:      http.MethodGet,
		Path:        "/health/live",
		Summary:     "Liveness",
		Description: "The process is up. Does not check Postgres or RabbitMQ.",
		Tags:        []string{"Health"},
	}, func(context.Context, *struct{}) (*liveOutput, error) {
		return &liveOutput{Body: liveBody{Status: "ok"}}, nil
	})

	huma.Register(api, huma.Operation{
		OperationID: "healthReady",
		Method:      http.MethodGet,
		Path:        "/health/ready",
		Summary:     "Readiness",
		Description: "200 when every dependency answers, 503 otherwise. The body shape is the same in both cases.",
		Tags:        []string{"Health"},
	}, func(ctx context.Context, _ *struct{}) (*readyOutput, error) {
		results := runHealthChecks(ctx, c.checks)
		status, code := "ok", http.StatusOK
		for _, res := range results {
			if res != "ok" {
				status, code = "error", http.StatusServiceUnavailable
				break
			}
		}
		if results == nil {
			results = map[string]string{}
		}
		return &readyOutput{Status: code, Body: readyBody{Status: status, Checks: results}}, nil
	})

	if op := api.OpenAPI().Paths["/health/ready"].Get; op != nil && op.Responses["200"] != nil {
		unavailable := *op.Responses["200"]
		unavailable.Description = "At least one dependency is unreachable."
		op.Responses["503"] = &unavailable
	}

	if c.webhooks != nil && c.userAuth != nil {
		registerWebhookRoutes(api, c.userAuth, c.webhooks)
	}

	if c.receive != nil {
		mux.Handle("POST /hooks/{webhookId}", c.receive)
		mux.Handle("POST /hooks/{webhookId}/{token}", c.receive)
	}

	return mux
}

// Run listens until ctx is cancelled, then shuts down gracefully.
func (c *HTTPController) Run(ctx context.Context) error {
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
