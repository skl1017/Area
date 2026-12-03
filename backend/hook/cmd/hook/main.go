// Command hook runs the hook-service: polling scheduler and webhook intake.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/rayan-ouer/Area/backend/hook/internal/health"
	"github.com/rayan-ouer/Area/backend/hook/internal/rabbit"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	if err := run(logger); err != nil {
		logger.Error("hook stopped", "error", err)
		os.Exit(1)
	}
}

func run(logger *slog.Logger) error {
	dbURL, err := requireEnv("DATABASE_URL")
	if err != nil {
		return err
	}
	amqpURL, err := requireEnv("AMQP_URL")
	if err != nil {
		return err
	}
	port := os.Getenv("PORT")
	if port == "" {
		port = "8080"
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	// NewWithConfig does not connect, so the service starts without postgres.
	pool, err := pgxpool.New(ctx, dbURL)
	if err != nil {
		return fmt.Errorf("invalid DATABASE_URL: %w", err)
	}
	defer pool.Close()

	amqpConn := rabbit.New(amqpURL)
	defer amqpConn.Close()

	srv := &http.Server{
		Addr: "0.0.0.0:" + port,
		Handler: health.Handler(map[string]health.Check{
			"postgres": pool.Ping,
			"rabbitmq": amqpConn.Ping,
		}),
		ReadHeaderTimeout: 5 * time.Second,
	}

	errCh := make(chan error, 1)
	go func() { errCh <- srv.ListenAndServe() }()
	logger.Info("hook started", "addr", srv.Addr)

	select {
	case err := <-errCh:
		return err
	case <-ctx.Done():
	}

	logger.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	return nil
}

func requireEnv(key string) (string, error) {
	v := os.Getenv(key)
	if v == "" {
		return "", fmt.Errorf("missing required environment variable %s", key)
	}
	return v, nil
}
