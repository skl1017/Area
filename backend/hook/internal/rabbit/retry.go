package rabbit

import (
	"context"
	"encoding/json"
	"fmt"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

// Shared retry and dead-letter topology (ARCHITECTURE.md, "Retries et q.dead").
// Arguments must match every other AREA consumer or RabbitMQ returns PRECONDITION_FAILED.
const (
	ExchangeRetry = "area.retry"
	ExchangeDLX   = "area.dlx"
	QueueDead     = "q.dead"

	// DeliveryLimit matches backend/worker/internal/broker/topology.go.
	DeliveryLimit = 20
)

// jobQueue matches broker.jobQueue in the Worker.
func jobQueue() amqp.Table {
	return amqp.Table{
		"x-queue-type":              "quorum",
		"x-delivery-limit":          DeliveryLimit,
		"x-dead-letter-exchange":    ExchangeDLX,
		"x-dead-letter-routing-key": QueueDead,
		"x-dead-letter-strategy":    "at-least-once",
		"x-overflow":                "reject-publish",
	}
}

// ConfirmWaitTimeout bounds how long we wait for a broker publish confirm.
const ConfirmWaitTimeout = 30 * time.Second

var retryTTLMs = map[string]int32{
	"q.retry.5s":  5_000,
	"q.retry.30s": 30_000,
	"q.retry.5m":  300_000,
}

// RetryQueueForAttempt maps the envelope attempt on intake to a delay queue.
func RetryQueueForAttempt(attempt int) (string, bool) {
	switch attempt {
	case 1:
		return "q.retry.5s", true
	case 2:
		return "q.retry.30s", true
	case 3:
		return "q.retry.5m", true
	default:
		return "", false
	}
}

// DeclareSharedRetryAndDLX declares area.retry, area.dlx, delay queues, q.dead.
func DeclareSharedRetryAndDLX(ch declarer) error {
	if err := ch.ExchangeDeclare(ExchangeRetry, "direct", true, false, false, false, nil); err != nil {
		return fmt.Errorf("declare %s: %w", ExchangeRetry, err)
	}
	if err := ch.ExchangeDeclare(ExchangeDLX, "direct", true, false, false, false, nil); err != nil {
		return fmt.Errorf("declare %s: %w", ExchangeDLX, err)
	}

	for name, ttl := range retryTTLMs {
		args := amqp.Table{
			"x-queue-type":           "quorum",
			"x-message-ttl":          ttl,
			"x-dead-letter-exchange": ExchangeDLX,
			"x-dead-letter-strategy": "at-least-once",
			"x-overflow":             "reject-publish",
		}
		if _, err := ch.QueueDeclare(name, true, false, false, false, args); err != nil {
			return fmt.Errorf("declare %s: %w", name, err)
		}
		if err := ch.QueueBind(name, name, ExchangeRetry, false, nil); err != nil {
			return fmt.Errorf("bind %s: %w", name, err)
		}
	}

	if _, err := ch.QueueDeclare(QueueDead, true, false, false, false, quorumArgs); err != nil {
		return fmt.Errorf("declare %s: %w", QueueDead, err)
	}
	if err := ch.QueueBind(QueueDead, QueueDead, ExchangeDLX, false, nil); err != nil {
		return fmt.Errorf("bind %s: %w", QueueDead, err)
	}
	return nil
}

// BindConsumerDLXReturn lets delay queues dead-letter back into consumerQueue via CC.
func BindConsumerDLXReturn(ch declarer, consumerQueue string) error {
	return ch.QueueBind(consumerQueue, consumerQueue, ExchangeDLX, false, nil)
}

// ForwardDead sends a poison or exhausted message to q.dead, then acks the delivery.
func ForwardDead(ctx context.Context, ch *amqp.Channel, consumerQueue string, d amqp.Delivery, body []byte, reason string) error {
	return forwardAndAck(ctx, ch, d, ExchangeDLX, QueueDead, body, reason, consumerQueue, nil)
}

// ForwardRetry republishes through the shared retry ladder, then acks the delivery.
func ForwardRetry(ctx context.Context, ch *amqp.Channel, consumerQueue string, d amqp.Delivery, body []byte, attempt int, reason string) error {
	retryQueue, ok := RetryQueueForAttempt(attempt)
	if !ok {
		return ForwardDead(ctx, ch, consumerQueue, d, body, reason)
	}

	var env messaging.Envelope
	if err := json.Unmarshal(body, &env); err != nil {
		return ForwardDead(ctx, ch, consumerQueue, d, body, reason)
	}
	env.Attempt = attempt + 1
	nextBody, err := json.Marshal(&env)
	if err != nil {
		return ForwardDead(ctx, ch, consumerQueue, d, body, reason)
	}

	cc := []interface{}{consumerQueue}
	return forwardAndAck(ctx, ch, d, ExchangeRetry, retryQueue, nextBody, reason, consumerQueue, cc)
}

func forwardAndAck(
	ctx context.Context,
	ch *amqp.Channel,
	d amqp.Delivery,
	exchange, routingKey string,
	body []byte,
	reason, consumerQueue string,
	cc []interface{},
) error {
	headers := amqp.Table{
		"x-error":        truncate(reason, 1000),
		"x-source-queue": consumerQueue,
	}
	if cc != nil {
		headers["CC"] = cc
	}

	dc, err := ch.PublishWithDeferredConfirmWithContext(ctx, exchange, routingKey, false, false, amqp.Publishing{
		ContentType:  "application/json",
		DeliveryMode: amqp.Persistent,
		MessageId:    d.MessageId,
		Headers:      headers,
		Body:         body,
	})
	if err != nil {
		return err
	}
	if err := waitDeferredConfirm(ctx, dc); err != nil {
		return err
	}
	return d.Ack(false)
}

func waitDeferredConfirm(ctx context.Context, dc *amqp.DeferredConfirmation) error {
	waitCtx, cancel := context.WithTimeout(ctx, ConfirmWaitTimeout)
	defer cancel()
	ok, err := dc.WaitContext(waitCtx)
	if err != nil {
		return fmt.Errorf("wait publish confirm: %w", err)
	}
	if !ok {
		return fmt.Errorf("publish not confirmed")
	}
	return nil
}

func truncate(s string, max int) string {
	if len(s) <= max {
		return s
	}
	return s[:max]
}
