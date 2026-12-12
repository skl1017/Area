package broker

import (
	"context"
	"fmt"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
)

const confirmTimeout = 10 * time.Second

// Publisher publishes on its own channel, in confirm mode: a message counts as
// sent only once the broker has confirmed it. It is safe for concurrent use.
type Publisher struct {
	ch *amqp.Channel
}

// NewPublisher opens the confirm channel on conn.
func NewPublisher(conn *amqp.Connection) (*Publisher, error) {
	ch, err := conn.Channel()
	if err != nil {
		return nil, fmt.Errorf("open publish channel: %w", err)
	}
	if err := ch.Confirm(false); err != nil {
		_ = ch.Close()
		return nil, fmt.Errorf("enable publisher confirms: %w", err)
	}
	return &Publisher{ch: ch}, nil
}

// Publish sends msg as a persistent JSON message and waits for the broker's
// confirm, at most confirmTimeout.
func (p *Publisher) Publish(ctx context.Context, exchange, key string, msg amqp.Publishing) error {
	ctx, cancel := context.WithTimeout(ctx, confirmTimeout)
	defer cancel()

	msg.DeliveryMode = amqp.Persistent
	if msg.ContentType == "" {
		msg.ContentType = "application/json"
	}
	dc, err := p.ch.PublishWithDeferredConfirmWithContext(ctx, exchange, key, false, false, msg)
	if err != nil {
		return fmt.Errorf("publish to %s/%s: %w", exchange, key, err)
	}
	ok, err := dc.WaitContext(ctx)
	if err != nil {
		return fmt.Errorf("confirm of %s/%s: %w", exchange, key, err)
	}
	if !ok {
		return fmt.Errorf("broker nacked the publish to %s/%s", exchange, key)
	}
	return nil
}

// Close closes the channel.
func (p *Publisher) Close() error {
	return p.ch.Close()
}
