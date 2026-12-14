// Command hook runs the hook-service: polling scheduler and webhook intake.
package main

import (
	"context"
	"errors"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"

	"github.com/rayan-ouer/Area/backend/hook/internal/config"
	"github.com/rayan-ouer/Area/backend/hook/internal/controller"
	"github.com/rayan-ouer/Area/backend/hook/internal/db"
	"github.com/rayan-ouer/Area/backend/hook/internal/rabbit"
	"github.com/rayan-ouer/Area/backend/hook/internal/repository"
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
	cfg, err := config.Load()
	if err != nil {
		return err
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	pool, err := db.New(ctx, cfg.DatabaseURL)
	if err != nil {
		return err
	}
	defer pool.Close()

	if err := db.Migrate(ctx, pool); err != nil {
		return err
	}

	amqpConn := rabbit.New(cfg.AMQPURL)
	defer amqpConn.Close()

	subRepo := repository.NewSubscriptionRepository(pool)
	seenRepo := repository.NewSeenEventRepository(pool)
	outboxRepo := repository.NewOutboxRepository(pool)
	tx := repository.NewTransactor(pool)
	publisher := rabbit.NewPublisher(amqpConn)

	eventCtrl := controller.NewEventController(amqpConn, subRepo, seenRepo, outboxRepo, tx, cfg.DefaultPollInterval, logger)
	schedCtrl := controller.NewSchedulerController(subRepo, outboxRepo, tx, logger)
	relayCtrl := controller.NewRelayController(outboxRepo, tx, publisher, logger)
	healthCtrl := controller.NewHealthController(cfg.Port, map[string]controller.Check{
		"postgres": pool.Ping,
		"rabbitmq": amqpConn.Ping,
	})

	var bg sync.WaitGroup
	bg.Add(3)
	go func() {
		defer bg.Done()
		eventCtrl.Run(ctx)
	}()
	go func() {
		defer bg.Done()
		schedCtrl.Run(ctx)
	}()
	go func() {
		defer bg.Done()
		relayCtrl.Run(ctx)
	}()

	errCh := make(chan error, 1)
	go func() { errCh <- healthCtrl.Run(ctx) }()
	logger.Info("hook started", "addr", healthCtrl.Addr())

	select {
	case err := <-errCh:
		stop()
		bg.Wait()
		return err
	case <-ctx.Done():
	}

	logger.Info("shutting down")
	if err := <-errCh; err != nil && !errors.Is(err, http.ErrServerClosed) {
		bg.Wait()
		return err
	}
	bg.Wait()
	return nil
}
