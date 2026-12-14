// Package consume shares the parallel AMQP consume loop between Worker consumers.
package consume

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"time"

	"github.com/google/uuid"
	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

const (
	// DefaultPrefetch is the number of unacked deliveries per consumer.
	DefaultPrefetch = 10
	DrainTimeout    = 10 * time.Second
	AbandonTimeout  = 10 * time.Second
	ErrorHeader     = "x-area-error"
)

// Publisher sends to RabbitMQ with confirms.
type Publisher interface {
	Publish(ctx context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error
	Done() <-chan struct{}
}

// DeliveryHandler processes one delivery; the loop settles it via Settle.
type DeliveryHandler func(ctx context.Context, pub Publisher, d amqp.Delivery)

// Parallel consumes one queue with one goroutine per in-flight delivery.
type Parallel struct {
	Queue     string
	Prefetch  int
	TagPrefix string
	Logger    *slog.Logger
}

// Run consumes until ctx is cancelled or the channel is lost.
func (p Parallel) Run(ctx context.Context, conn *amqp.Connection, pub Publisher, handle DeliveryHandler) error {
	if p.Prefetch <= 0 {
		p.Prefetch = DefaultPrefetch
	}
	if p.TagPrefix == "" {
		p.TagPrefix = "worker"
	}
	if p.Logger == nil {
		p.Logger = slog.Default()
	}

	ch, err := conn.Channel()
	if err != nil {
		return fmt.Errorf("open consume channel: %w", err)
	}
	defer func() { _ = ch.Close() }()
	if err := ch.Qos(p.Prefetch, 0, false); err != nil {
		return fmt.Errorf("set prefetch: %w", err)
	}
	tag := p.TagPrefix + "-" + uuid.NewString()
	deliveries, err := ch.Consume(p.Queue, tag, false, false, false, false, nil)
	if err != nil {
		return fmt.Errorf("consume %s: %w", p.Queue, err)
	}
	p.Logger.Info("consuming", "queue", p.Queue, "prefetch", p.Prefetch)

	jobCtx, cancelJobs := context.WithCancel(context.WithoutCancel(ctx))
	defer cancelJobs()
	var inFlight sync.WaitGroup
	abandon := func() {
		cancelJobs()
		if !Wait(&inFlight, AbandonTimeout) {
			p.Logger.Error("cancelled deliveries still running, they may run twice")
		}
	}
	for {
		select {
		case <-ctx.Done():
			_ = ch.Cancel(tag, false)
			if !Wait(&inFlight, DrainTimeout) {
				p.Logger.Warn("deliveries still running at shutdown, left to redelivery")
				abandon()
			}
			return nil
		case <-pub.Done():
			abandon()
			return errors.New("publish channel closed")
		case d, ok := <-deliveries:
			if !ok {
				abandon()
				return errors.New("delivery channel closed")
			}
			inFlight.Go(func() { handle(jobCtx, pub, d) })
		}
	}
}

// Wait reports whether every goroutine in inFlight finished within timeout.
func Wait(inFlight *sync.WaitGroup, timeout time.Duration) bool {
	done := make(chan struct{})
	go func() {
		inFlight.Wait()
		close(done)
	}()
	select {
	case <-done:
		return true
	case <-time.After(timeout):
		return false
	}
}

// forwardHeaders copies the headers of a delivery to publish it again, without
// those that route or trace its past trips: a CC kept from a retry would send
// the copy back to its queue too (area.dlx routes on CC), and x-death and the
// like are the broker's own record.
func forwardHeaders(h amqp.Table, cause error) amqp.Table {
	out := amqp.Table{}
	for k, v := range h {
		switch {
		case k == "CC", k == "BCC", strings.HasPrefix(k, "x-death"),
			strings.HasPrefix(k, "x-first-death"), strings.HasPrefix(k, "x-last-death"):
		default:
			out[k] = v
		}
	}
	out[ErrorHeader] = cause.Error()
	return out
}

// DeadLetter moves the message to q.dead, then acks it.
func DeadLetter(ctx context.Context, pub Publisher, d amqp.Delivery, cause error, logger *slog.Logger) {
	headers := forwardHeaders(d.Headers, cause)
	err := pub.Publish(ctx, broker.ExchangeDLX, broker.QueueDead, true, amqp.Publishing{
		ContentType: d.ContentType,
		MessageId:   d.MessageId,
		Type:        d.Type,
		Headers:     headers,
		Body:        d.Body,
	})
	if err != nil {
		logger.Error("send to q.dead failed, requeueing", "error", err, "message_id", d.MessageId)
		if err := d.Nack(false, true); err != nil {
			logger.Warn("nack failed", "error", err, "message_id", d.MessageId)
		}
		return
	}
	if err := d.Ack(false); err != nil {
		logger.Warn("ack failed", "error", err, "message_id", d.MessageId)
	}
}

// Retry sends d back to source after a delay (ARCHITECTURE.md, "Retries et
// q.dead"): its envelope, attempt + 1, goes to area.retry through the delay
// queue of its attempt, with source in CC, then d is acked. If that publication
// is not confirmed, d goes to q.dead instead: a requeue would run it again at
// once, and the retry may have been routed all the same (confirm timeout), so
// d must not stay live beside it. Retry reports false, and leaves d unsettled,
// once the envelope has used its three retries: the caller gives up on it.
func Retry(ctx context.Context, pub Publisher, d amqp.Delivery, source string, cause error, logger *slog.Logger) bool {
	body, attempt, err := message.NextAttempt(d.Body)
	if err != nil {
		DeadLetter(ctx, pub, d, fmt.Errorf("cannot retry: %w", err), logger)
		return true
	}
	queue, ok := broker.RetryQueue(attempt - 1)
	if !ok {
		return false
	}
	headers := forwardHeaders(d.Headers, cause)
	// area.retry routes on the delay queue only; once the TTL expires, area.dlx
	// routes on every key, CC included, and only source is bound to it.
	headers["CC"] = []any{source}
	err = pub.Publish(ctx, broker.ExchangeRetry, queue, true, amqp.Publishing{
		ContentType: d.ContentType,
		MessageId:   d.MessageId,
		Type:        d.Type,
		Headers:     headers,
		Body:        body,
	})
	if err != nil {
		logger.Error("send to retry not confirmed, moving to q.dead", "error", err, "queue", queue, "message_id", d.MessageId)
		DeadLetter(ctx, pub, d, fmt.Errorf("%w (send to %s not confirmed: %w)", cause, queue, err), logger)
		return true
	}
	logger.Warn("retry scheduled", "queue", queue, "next_attempt", attempt, "error", cause, "message_id", d.MessageId)
	Ack(d, logger)
	return true
}

// Ack ignores cancellation: the broker redelivers when ctx is cancelled.
func Ack(d amqp.Delivery, logger *slog.Logger) {
	if err := d.Ack(false); err != nil {
		logger.Warn("ack failed", "error", err, "message_id", d.MessageId)
	}
}
