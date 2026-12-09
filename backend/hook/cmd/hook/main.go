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
	"strconv"
	"sync"
	"syscall"
	"time"

	"github.com/rayan-ouer/Area/backend/hook/internal/consumer"
	"github.com/rayan-ouer/Area/backend/hook/internal/db"
	"github.com/rayan-ouer/Area/backend/hook/internal/health"
	"github.com/rayan-ouer/Area/backend/hook/internal/outbox"
	"github.com/rayan-ouer/Area/backend/hook/internal/rabbit"
	"github.com/rayan-ouer/Area/backend/hook/internal/scheduler"
	"github.com/rayan-ouer/Area/backend/hook/internal/subscription"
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
	defaultPoll := 60
	if v := os.Getenv("HOOK_DEFAULT_POLL_INTERVAL_SEC"); v != "" {
		n, err := strconv.Atoi(v)
		if err != nil || n <= 0 {
			return fmt.Errorf("invalid HOOK_DEFAULT_POLL_INTERVAL_SEC: %q", v)
		}
		defaultPoll = n
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	pool, err := db.New(ctx, dbURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		return fmt.Errorf("migrate: %w", err)
	}

	amqpConn := rabbit.New(amqpURL)
	defer amqpConn.Close()

	subs := subscription.NewStore(pool, defaultPoll)
	sched := scheduler.NewRunner(pool, logger)
	relay := outbox.NewRelay(pool, amqpConn, logger)
	evHandler := consumer.NewHandler(subs, logger)
	evConsumer := consumer.NewRunner(amqpConn, evHandler, logger)

	var bg sync.WaitGroup
	bg.Add(3)
	go func() {
		defer bg.Done()
		sched.Loop(ctx)
	}()
	go func() {
		defer bg.Done()
		relay.Loop(ctx)
	}()
	go func() {
		defer bg.Done()
		evConsumer.Loop(ctx)
	}()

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
		stop()
		bg.Wait()
		return err
	case <-ctx.Done():
	}

	logger.Info("shutting down")
	shutdownCtx, cancel := context.WithTimeout(context.Background(), 10*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutdownCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		return err
	}
	bg.Wait()
	return nil
}

func requireEnv(key string) (string, error) {
	v := os.Getenv(key)
	if v == "" {
		return "", fmt.Errorf("missing required environment variable %s", key)
	}
	return v, nil
}
