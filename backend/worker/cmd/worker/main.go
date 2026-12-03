// Command worker is the stateless job executor of AREA.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/health"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	amqpURL := os.Getenv("AMQP_URL")
	if amqpURL == "" {
		logger.Error("missing required environment variable", "name", "AMQP_URL")
		os.Exit(1)
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	mq := broker.New(amqpURL)
	srv := &http.Server{
		Addr:              "0.0.0.0:" + port,
		Handler:           health.Handler(map[string]health.Check{"rabbitmq": mq.Ping}),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	errCh := make(chan error, 1)
	go func() { errCh <- srv.ListenAndServe() }()
	logger.Info("worker started", "addr", srv.Addr)

	select {
	case err := <-errCh:
		logger.Error("http server failed", "error", err)
		os.Exit(1)
	case <-ctx.Done():
	}

	logger.Info("shutting down")
	shutCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		logger.Error("shutdown failed", "error", err)
	}
	if err := mq.Close(); err != nil {
		logger.Error("close rabbitmq failed", "error", err)
	}
}
