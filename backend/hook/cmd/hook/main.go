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
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
	"github.com/rayan-ouer/Area/backend/serviceauth"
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
	webhookRepo := repository.NewWebhookRepository(pool)
	tx := repository.NewTransactor(pool)
	publisher := rabbit.NewPublisher(amqpConn)

	verifier, err := serviceauth.NewVerifier(serviceauth.VerifierConfig{
		JWKSURL:  cfg.JWKSURL,
		Issuer:   cfg.JWTIssuer,
		Audience: cfg.JWTAudience,
	})
	if err != nil {
		return err
	}

	eventCtrl := controller.NewEventController(amqpConn, subRepo, seenRepo, outboxRepo, tx, cfg.DefaultPollInterval, logger)
	schedCtrl := controller.NewSchedulerController(subRepo, outboxRepo, tx, logger)
	relayCtrl := controller.NewRelayController(outboxRepo, tx, publisher, logger)
	webhookSvc := service.NewWebhookService(webhookRepo, cfg.WebhookSecrets, cfg.GatewayOrigin)
	receiveSvc := service.NewWebhookReceiveService(webhookRepo, outboxRepo, tx, cfg.WebhookSecrets)
	httpCtrl := controller.NewHTTPController(cfg.Port, map[string]controller.Check{
		"postgres": pool.Ping,
		"rabbitmq": amqpConn.Ping,
	}, &controller.JWTUserAuth{Verifier: verifier}, webhookSvc, receiveSvc)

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
	go func() { errCh <- httpCtrl.Run(ctx) }()
	logger.Info("hook started", "addr", httpCtrl.Addr())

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
