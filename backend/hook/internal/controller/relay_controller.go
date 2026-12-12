package controller

import (
	"context"
	"log/slog"
	"time"

	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

// RelayController runs the outbox relay loop.
type RelayController struct {
	svc    *service.RelayService
	logger *slog.Logger
}

// NewRelayController wires the outbox relay.
func NewRelayController(
	outbox service.OutboxRepository,
	tx service.Transactor,
	publisher service.Publisher,
	logger *slog.Logger,
) *RelayController {
	if logger == nil {
		logger = slog.Default()
	}
	return &RelayController{
		svc:    service.NewRelayService(outbox, tx, publisher),
		logger: logger,
	}
}

// Run publishes pending rows once per second until ctx is cancelled.
func (c *RelayController) Run(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			if err := c.svc.PublishBatch(ctx); err != nil && ctx.Err() == nil {
				c.logger.Error("outbox relay failed", "error", err)
			}
		}
	}
}
