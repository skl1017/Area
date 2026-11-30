// Package common holds the RabbitMQ topology and helpers shared by the
// producer and the worker.
package common

import (
	"context"
	"fmt"
	"os"

	amqp "github.com/rabbitmq/amqp091-go"
)

const (
	Exchange   = "workflow"
	RunQueue   = "workflow.run"
	RetryQueue = "workflow.retry"
	DLQ        = "workflow.dlq"

	// MaxAttempts is the total number of executions before a job goes to the DLQ.
	MaxAttempts = 3
	// RetryDelayMs is how long a failed job waits in the retry queue.
	RetryDelayMs = 5000

	AttemptHeader = "x-attempt"
	ErrorHeader   = "x-last-error"
)

// Job is the message published on workflow.run.
type Job struct {
	ID   string `json:"id"`
	Node string `json:"node"`
}

func URL() string {
	if u := os.Getenv("AMQP_URL"); u != "" {
		return u
	}
	return "amqp://area:area@localhost:5672/"
}

// DeclareTopology is idempotent: both producer and worker call it at startup.
//
//	workflow (direct) --workflow.run-->   workflow.run   (quorum)
//	                  --workflow.retry--> workflow.retry (quorum, TTL, dead-letters back to workflow.run)
//	                  --workflow.dlq-->   workflow.dlq   (quorum)
func DeclareTopology(ch *amqp.Channel) error {
	if err := ch.ExchangeDeclare(Exchange, "direct", true, false, false, false, nil); err != nil {
		return fmt.Errorf("declare exchange: %w", err)
	}
	queues := map[string]amqp.Table{
		RunQueue: {"x-queue-type": "quorum"},
		RetryQueue: {
			"x-queue-type":              "quorum",
			"x-message-ttl":             int32(RetryDelayMs),
			"x-dead-letter-exchange":    Exchange,
			"x-dead-letter-routing-key": RunQueue,
			// Without these two, quorum queues dead-letter "at most once".
			"x-dead-letter-strategy": "at-least-once",
			"x-overflow":             "reject-publish",
		},
		DLQ: {"x-queue-type": "quorum"},
	}
	for name, args := range queues {
		if _, err := ch.QueueDeclare(name, true, false, false, false, args); err != nil {
			return fmt.Errorf("declare %s: %w", name, err)
		}
		if err := ch.QueueBind(name, name, Exchange, false, nil); err != nil {
			return fmt.Errorf("bind %s: %w", name, err)
		}
	}
	return nil
}

// Publish sends a persistent message and waits for the broker's confirm.
// The channel must be in confirm mode (ch.Confirm(false)).
func Publish(ctx context.Context, ch *amqp.Channel, routingKey string, body []byte, headers amqp.Table) error {
	dc, err := ch.PublishWithDeferredConfirmWithContext(ctx, Exchange, routingKey, true, false, amqp.Publishing{
		ContentType:  "application/json",
		DeliveryMode: amqp.Persistent,
		Headers:      headers,
		Body:         body,
	})
	if err != nil {
		return err
	}
	ok, err := dc.WaitContext(ctx)
	if err != nil {
		return err
	}
	if !ok {
		return fmt.Errorf("broker nacked publish to %s", routingKey)
	}
	return nil
}

// Attempt reads the attempt counter (0 for the first execution).
func Attempt(h amqp.Table) int {
	switch v := h[AttemptHeader].(type) {
	case int32:
		return int(v)
	case int64:
		return int(v)
	case int:
		return v
	}
	return 0
}
