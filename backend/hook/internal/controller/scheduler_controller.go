package controller

import (
	"context"
	"log/slog"
	"time"

	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

// SchedulerController runs the polling scheduler loop.
type SchedulerController struct {
	svc    *service.SchedulerService
	logger *slog.Logger
}

// NewSchedulerController wires the scheduler.
func NewSchedulerController(
	subs service.SubscriptionRepository,
	outbox service.OutboxRepository,
	tx service.Transactor,
	logger *slog.Logger,
) *SchedulerController {
	if logger == nil {
		logger = slog.Default()
	}
	return &SchedulerController{
		svc:    service.NewSchedulerService(subs, outbox, tx),
		logger: logger,
	}
}

// Run runs Tick every second until ctx is cancelled.
func (c *SchedulerController) Run(ctx context.Context) {
	ticker := time.NewTicker(time.Second)
	defer ticker.Stop()
	for {
		select {
		case <-ctx.Done():
			return
		case <-ticker.C:
			n, err := c.svc.Tick(ctx)
			if err != nil && ctx.Err() == nil {
				c.logger.Error("scheduler tick failed", "error", err)
			} else if n > 0 {
				c.logger.Debug("scheduler claimed subscriptions", "count", n)
			}
		}
	}
}
