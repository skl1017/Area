// Package consumer applies workflow lifecycle events to trigger subscriptions.
package consumer

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"time"

	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
	"github.com/rayan-ouer/Area/backend/hook/internal/rabbit"
	"github.com/rayan-ouer/Area/backend/hook/internal/subscription"
)

const (
	queueName = "q.hook.events"
	prefetch  = 10
)

// Handler routes incoming area.events messages.
type Handler struct {
	subs   *subscription.Store
	logger *slog.Logger
}

// NewHandler returns an event consumer handler.
func NewHandler(subs *subscription.Store, logger *slog.Logger) *Handler {
	if logger == nil {
		logger = slog.Default()
	}
	return &Handler{subs: subs, logger: logger}
}

// HandleDelivery processes one message; caller ack/nacks.
func (h *Handler) HandleDelivery(ctx context.Context, body []byte) error {
	env, err := messaging.ParseEnvelope(body)
	if err != nil {
		return permanent(err)
	}

	switch env.Type {
	case messaging.TypeWorkflowActivated:
		var data messaging.WorkflowLifecycleData
		if err := json.Unmarshal(env.Data, &data); err != nil {
			return permanent(err)
		}
		return h.subs.UpsertActivated(ctx, data)
	case messaging.TypeWorkflowDeactivated:
		var data messaging.WorkflowLifecycleData
		if err := json.Unmarshal(env.Data, &data); err != nil {
			return permanent(err)
		}
		return h.subs.DeleteByWorkflow(ctx, data.WorkflowID)
	case messaging.TypeTriggerPolled:
		var data messaging.TriggerPolledData
		if err := json.Unmarshal(env.Data, &data); err != nil {
			return permanent(err)
		}
		return h.handleTriggerPolled(ctx, data)
	default:
		h.logger.Debug("ignored event type", "type", env.Type)
		return nil
	}
}

func (h *Handler) handleTriggerPolled(ctx context.Context, data messaging.TriggerPolledData) error {
	sub, err := h.subs.GetByID(ctx, data.SubscriptionID)
	if err != nil {
		return err
	}
	if sub == nil {
		return nil
	}

	keys := make([]string, 0, len(data.Events))
	for _, ev := range data.Events {
		if ev.Key != "" {
			keys = append(keys, ev.Key)
		}
	}

	switch sub.Status {
	case "baseline":
		return h.subs.CompleteBaseline(ctx, data.SubscriptionID, data.Cursor, keys)
	case "active":
		// T059: deduplicate seen_events and enqueue workflow.run for new keys.
		return h.subs.UpdateCursorOnly(ctx, data.SubscriptionID, data.Cursor)
	default:
		return nil
	}
}

// ErrPermanent marks a poison message that must not be requeued.
var ErrPermanent = errors.New("permanent consumer error")

func permanent(cause error) error {
	return fmt.Errorf("%w: %w", ErrPermanent, cause)
}

// IsPermanent reports whether the message must not be requeued.
func IsPermanent(err error) bool {
	return errors.Is(err, ErrPermanent)
}

// Runner consumes q.hook.events with reconnect and manual ack.
type Runner struct {
	amqp    *rabbit.Conn
	handler *Handler
	logger  *slog.Logger
}

// NewRunner wires the AMQP consumer loop.
func NewRunner(amqpConn *rabbit.Conn, handler *Handler, logger *slog.Logger) *Runner {
	if logger == nil {
		logger = slog.Default()
	}
	return &Runner{amqp: amqpConn, handler: handler, logger: logger}
}

// Loop consumes until ctx is cancelled.
func (r *Runner) Loop(ctx context.Context) {
	backoff := time.Second
	for {
		if ctx.Err() != nil {
			return
		}
		err := r.consumeOnce(ctx)
		if ctx.Err() != nil {
			return
		}
		if err != nil {
			r.logger.Error("consumer stopped", "error", err, "retry_in", backoff.String())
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

func (r *Runner) consumeOnce(ctx context.Context) error {
	conn, err := r.amqp.Get(ctx)
	if err != nil {
		return err
	}
	ch, err := conn.Channel()
	if err != nil {
		return err
	}
	defer func() { _ = ch.Close() }()

	if err := ch.Qos(prefetch, 0, false); err != nil {
		return err
	}
	if err := rabbit.DeclareTopology(ch); err != nil {
		return err
	}

	deliveries, err := ch.Consume(queueName, "", false, false, false, false, nil)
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
			err := r.handler.HandleDelivery(ctx, d.Body)
			if err != nil {
				if IsPermanent(err) {
					_ = d.Nack(false, false)
				} else {
					_ = d.Nack(false, true)
				}
				continue
			}
			_ = d.Ack(false)
		}
	}
}
