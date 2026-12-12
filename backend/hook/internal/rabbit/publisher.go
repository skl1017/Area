package rabbit

import (
	"context"
	"fmt"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/hook/internal/domain"
)

// Publisher publishes outbox messages to RabbitMQ with publisher confirms.
type Publisher struct {
	conn *Conn
}

// NewPublisher returns a Publisher.
func NewPublisher(conn *Conn) *Publisher {
	return &Publisher{conn: conn}
}

// PublishConfirmed publishes all messages and waits for broker confirms.
func (p *Publisher) PublishConfirmed(ctx context.Context, messages []domain.OutboxMessage) error {
	if len(messages) == 0 {
		return nil
	}

	conn, err := p.conn.Get(ctx)
	if err != nil {
		return err
	}

	ch, err := conn.Channel()
	if err != nil {
		return fmt.Errorf("open channel: %w", err)
	}
	defer func() { _ = ch.Close() }()

	if err := ch.Confirm(false); err != nil {
		return fmt.Errorf("confirm mode: %w", err)
	}
	confirmOK := ch.NotifyPublish(make(chan amqp.Confirmation, len(messages)))

	if err := DeclareExchanges(ch); err != nil {
		return err
	}

	for _, rec := range messages {
		if err := ch.PublishWithContext(ctx, rec.Exchange, rec.RoutingKey, false, false, amqp.Publishing{
			ContentType:  "application/json",
			DeliveryMode: amqp.Persistent,
			Body:         rec.Payload,
		}); err != nil {
			return fmt.Errorf("publish outbox %d: %w", rec.ID, err)
		}
	}

	for range messages {
		conf := <-confirmOK
		if !conf.Ack {
			return fmt.Errorf("publish not confirmed")
		}
	}
	return nil
}
