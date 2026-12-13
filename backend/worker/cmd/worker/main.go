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

	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/catalog"
	"github.com/rayan-ouer/Area/backend/worker/internal/config"
	"github.com/rayan-ouer/Area/backend/worker/internal/health"
	"github.com/rayan-ouer/Area/backend/worker/internal/jobs"
)

func main() {
	logger := slog.New(slog.NewJSONHandler(os.Stdout, nil))
	slog.SetDefault(logger)

	cfg, err := config.Load()
	if err != nil {
		logger.Error("invalid configuration", "error", err)
		os.Exit(1)
	}
	if cfg.Service == nil {
		logger.Warn("SERVICE_CLIENT_SECRET empty: no service token, nodes that need a connection will fail")
	}

	// An invalid registry stops the Worker: it never announces a wrong catalog.
	announced, err := catalog.Build()
	if err != nil {
		logger.Error("invalid node registry", "error", err)
		os.Exit(1)
	}

	hostname, _ := os.Hostname()
	mq := broker.New(cfg.AMQPURL, "worker@"+hostname, logger)
	consumer := jobs.NewConsumer(jobs.LogHandler(logger), logger)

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
			return session(ctx, conn, announced, consumer, logger)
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
func session(ctx context.Context, conn *amqp.Connection, announced catalog.Announced, consumer *jobs.Consumer, logger *slog.Logger) error {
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

	return consumer.Run(ctx, conn, pub)
}
