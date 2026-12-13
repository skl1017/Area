// Package controller hosts hook-service entrypoints (AMQP, schedulers, HTTP).
package controller

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
	"github.com/rayan-ouer/Area/backend/hook/internal/rabbit"
	"github.com/rayan-ouer/Area/backend/hook/internal/service"
)

const (
	eventQueueName = "q.hook.events"
	eventPrefetch  = 10
)

// ErrPermanent marks a poison message that must not be requeued.
var ErrPermanent = errors.New("permanent consumer error")

// EventController consumes workflow and trigger events from area.events.
type EventController struct {
	conn   *rabbit.Conn
	svc    *service.SubscriptionService
	poll   *service.PollResultService
	logger *slog.Logger
}

// NewEventController wires the AMQP event consumer.
func NewEventController(
	conn *rabbit.Conn,
	subs service.SubscriptionRepository,
	seen service.SeenEventRepository,
	outbox service.OutboxRepository,
	tx service.Transactor,
	defaultPollIntervalSec int,
	logger *slog.Logger,
) *EventController {
	if logger == nil {
		logger = slog.Default()
	}
	return &EventController{
		conn:   conn,
		svc:    service.NewSubscriptionService(subs, tx, defaultPollIntervalSec),
		poll:   service.NewPollResultService(subs, seen, outbox, tx),
		logger: logger,
	}
}

// HandleDelivery processes one message; caller ack/nacks.
func (c *EventController) HandleDelivery(ctx context.Context, body []byte) error {
	env, err := messaging.ParseEnvelope(body)
	if err != nil {
		return permanent(err)
	}

	occurredAt, err := messaging.ParseOccurredAt(env.OccurredAt)
	if err != nil {
		return permanent(err)
	}

	switch env.Type {
	case messaging.TypeWorkflowActivated:
		var data messaging.WorkflowLifecycleData
		if err := json.Unmarshal(env.Data, &data); err != nil {
			return permanent(err)
		}
		return c.svc.Activate(ctx, data, occurredAt)
	case messaging.TypeWorkflowDeactivated:
		var data messaging.WorkflowLifecycleData
		if err := json.Unmarshal(env.Data, &data); err != nil {
			return permanent(err)
		}
		return c.svc.Deactivate(ctx, data, occurredAt)
	case messaging.TypeTriggerPolled:
		var data messaging.TriggerPolledData
		if err := json.Unmarshal(env.Data, &data); err != nil {
			return permanent(err)
		}
		if err := data.Validate(); err != nil {
			return errors.Join(domain.ErrInvalidInput, err)
		}
		return c.poll.HandlePolled(ctx, data)
	default:
		c.logger.Debug("ignored event type", "type", env.Type)
		return nil
	}
}

func permanent(cause error) error {
	return fmt.Errorf("%w: %w", ErrPermanent, cause)
}

// IsPermanent reports whether the message must not be requeued.
func IsPermanent(err error) bool {
	return errors.Is(err, ErrPermanent) || errors.Is(err, domain.ErrInvalidInput)
}

// Run consumes until ctx is cancelled.
func (c *EventController) Run(ctx context.Context) {
	backoff := time.Second
	for {
		if ctx.Err() != nil {
			return
		}
		err := c.consumeOnce(ctx)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			c.logger.Error("consumer stopped", "error", err, "retry_in", backoff.String())
			select {
			case <-ctx.Done():
				return
			case <-time.After(backoff):
			}
			if backoff < 30*time.Second {
				backoff *= 2
			}
			continue
		}
		backoff = time.Second
	}
}

func (c *EventController) consumeOnce(ctx context.Context) error {
	conn, err := c.conn.Get(ctx)
	if err != nil {
		return err
	}
	ch, err := conn.Channel()
	if err != nil {
		return err
	}
	defer func() { _ = ch.Close() }()

	if err := ch.Qos(eventPrefetch, 0, false); err != nil {
		return err
	}
	if err := rabbit.DeclareTopology(ch); err != nil {
		return err
	}
	if err := ch.Confirm(false); err != nil {
		return fmt.Errorf("confirm mode: %w", err)
	}

	deliveries, err := ch.Consume(eventQueueName, "", false, false, false, false, nil)
	if err != nil {
		return err
	}

	for {
		select {
		case <-ctx.Done():
			return ctx.Err()
		case d, ok := <-deliveries:
			if !ok {
				return fmt.Errorf("delivery channel closed")
			}
			err := c.HandleDelivery(ctx, d.Body)
			if err != nil {
				c.logger.Error("event delivery failed", "error", err, "permanent", IsPermanent(err))
				if IsPermanent(err) {
					if fwdErr := rabbit.ForwardDead(ctx, ch, eventQueueName, d, d.Body, err.Error()); fwdErr != nil {
						c.logger.Error("forward to dead failed", "error", fwdErr)
						_ = d.Nack(false, true)
					}
				} else {
					attempt := messaging.AttemptFromBody(d.Body)
					if fwdErr := rabbit.ForwardRetry(ctx, ch, eventQueueName, d, d.Body, attempt, err.Error()); fwdErr != nil {
						c.logger.Error("forward to retry failed", "error", fwdErr)
						_ = d.Nack(false, true)
					}
				}
				continue
			}
			_ = d.Ack(false)
		}
	}
}
