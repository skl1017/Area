// Command worker is the stateless job executor of AREA.
package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net/http"
	"os"
	"os/signal"
	"sync"
	"syscall"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/shared-node/nodes"
	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/catalog"
	"github.com/rayan-ouer/Area/backend/worker/internal/config"
	"github.com/rayan-ouer/Area/backend/worker/internal/connector"
	"github.com/rayan-ouer/Area/backend/worker/internal/engine"
	"github.com/rayan-ouer/Area/backend/worker/internal/health"
	"github.com/rayan-ouer/Area/backend/worker/internal/jobs"
	"github.com/rayan-ouer/Area/backend/worker/internal/polls"
	"github.com/rayan-ouer/Area/backend/worker/internal/workflows"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	cfg, err := config.Load()
	if err != nil {
		logger.Error("invalid configuration", "error", err)
		os.Exit(1)
	}

	// An invalid registry stops the Worker: it never announces a wrong catalog.
	announced, err := catalog.Build()
	if err != nil {
		logger.Error("invalid node registry", "error", err)
		os.Exit(1)
	}

	registry, err := nodes.Registry()
	if err != nil {
		logger.Error("invalid node registry", "error", err)
		os.Exit(1)
	}
	eng := &engine.Engine{
		Registry:    registry,
		HTTP:        &http.Client{Timeout: engine.DefaultNodeTimeout},
		Log:         logger,
		NodeTimeout: engine.DefaultNodeTimeout,
		RunTimeout:  engine.DefaultRunTimeout,
	}
	var versions jobs.VersionLoader = workflows.Unavailable{}
	var tokens polls.TokenSource
	nodeHTTP := sharednode.HTTPClient(&http.Client{Timeout: 30 * time.Second})
	if cfg.Service == nil {
		logger.Warn("SERVICE_CLIENT_SECRET empty: no service token, every run will fail")
	} else {
		conn, err := connector.New(cfg.Service)
		if err != nil {
			logger.Error("connector client", "error", err)
			os.Exit(1)
		}
		eng.Credentials = conn.Credentials
		tokens = conn
		if versions, err = workflows.New(cfg.Service); err != nil {
			logger.Error("workflow client", "error", err)
			os.Exit(1)
		}
	}

	hostname, _ := os.Hostname()
	mq := broker.New(cfg.AMQPURL, "worker@"+hostname, logger)
	runConsumer := jobs.NewConsumer(jobs.RunHandler(versions, eng, logger), cfg.Prefetch, logger)
	pollConsumer := polls.NewConsumer(registry, tokens, nodeHTTP, logger)

	srv := &http.Server{
		Addr:              "0.0.0.0:" + cfg.Port,
		Handler:           health.Handler(map[string]health.Check{"rabbitmq": mq.Ping}),
		ReadHeaderTimeout: 5 * time.Second,
	}

	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGTERM, syscall.SIGINT)
	defer stop()

	errCh := make(chan error, 1)
	go func() { errCh <- srv.ListenAndServe() }()
	mqDone := make(chan struct{})
	go func() {
		defer close(mqDone)
		mq.Run(ctx, func(ctx context.Context, conn *amqp.Connection) error {
			return session(ctx, conn, announced, runConsumer, pollConsumer, logger)
		})
	}()
	logger.Info("worker started", "addr", srv.Addr, "catalog_hash", announced.Catalog.CatalogHash)

	select {
	case err := <-errCh:
		logger.Error("http server failed", "error", err)
		os.Exit(1)
	case <-ctx.Done():
	}

	logger.Info("shutting down")
	// Stops consuming and lets the jobs in progress finish and be acked.
	<-mqDone
	shutCtx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
	defer cancel()
	if err := srv.Shutdown(shutCtx); err != nil && !errors.Is(err, http.ErrServerClosed) {
		logger.Error("shutdown failed", "error", err)
	}
}

// session is what the Worker does on each RabbitMQ connection: declare the
// topology, then announce the catalog in the background and consume until the
// connection or the publish channel is lost.
func session(ctx context.Context, conn *amqp.Connection, announced catalog.Announced, runConsumer *jobs.Consumer, pollConsumer *polls.Consumer, logger *slog.Logger) error {
	ch, err := conn.Channel()
	if err != nil {
		return fmt.Errorf("open declare channel: %w", err)
	}
	err = broker.Declare(ch)
	_ = ch.Close()
	if err != nil {
		return err
	}

	pub, err := broker.NewPublisher(conn)
	if err != nil {
		return err
	}
	defer func() { _ = pub.Close() }()

	announceCtx, stopAnnounce := context.WithCancel(ctx)
	var announcing sync.WaitGroup
	announcing.Go(func() { catalog.AnnounceUntilDone(announceCtx, pub, announced, logger) })
	defer announcing.Wait()
	defer stopAnnounce()

	errCh := make(chan error, 3)
	go func() { errCh <- runConsumer.Run(ctx, conn, pub) }()
	go func() { errCh <- pollConsumer.Run(ctx, conn, pub) }()
	go func() { errCh <- pollConsumer.RunWebhook(ctx, conn, pub) }()
	return firstConsumerError(<-errCh, <-errCh, <-errCh)
}

// firstConsumerError reports the first failure that is not the shutdown cancellation.
// A nil result means every consumer stopped cleanly, including when ctx is done.
func firstConsumerError(errs ...error) error {
	for _, err := range errs {
		if err != nil && !errors.Is(err, context.Canceled) {
			return err
		}
	}
	return nil
}
