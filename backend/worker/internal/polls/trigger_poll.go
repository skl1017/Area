// Package polls consumes trigger.poll jobs and publishes trigger.polled events.
package polls

import (
	"context"
	"encoding/json"
	"errors"
	"fmt"
	"log/slog"
	"runtime/debug"
	"time"

	"github.com/google/uuid"
	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/authretry"
	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/consume"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

const (
	TypeTriggerPoll   = "trigger.poll"
	TypeTriggerPolled = "trigger.polled"
	pollTimeout       = 30 * time.Second
)

// ErrPermanent marks a poison poll message.
var ErrPermanent = errors.New("permanent poll error")

type publisher = consume.Publisher

// Consumer runs trigger polls through the node registry.
type Consumer struct {
	registry *sharednode.Registry
	tokens   TokenSource
	http     sharednode.HTTPClient
	logger   *slog.Logger
}

// NewConsumer returns a trigger.poll consumer.
func NewConsumer(registry *sharednode.Registry, tokens TokenSource, httpClient sharednode.HTTPClient, logger *slog.Logger) *Consumer {
	if logger == nil {
		logger = slog.Default()
	}
	return &Consumer{registry: registry, tokens: tokens, http: httpClient, logger: logger}
}

// Run consumes q.trigger.poll until ctx is cancelled or the broker is lost.
func (c *Consumer) Run(ctx context.Context, conn *amqp.Connection, pub publisher) error {
	p := consume.Parallel{
		Queue:     broker.QueueTriggerPoll,
		Prefetch:  consume.DefaultPrefetch,
		TagPrefix: "trigger-poll",
		Logger:    c.logger,
	}
	return p.Run(ctx, conn, pub, func(jobCtx context.Context, pub publisher, d amqp.Delivery) {
		c.handle(jobCtx, pub, d)
	})
}

// HandleForTest exposes one delivery handler for unit tests.
func (c *Consumer) HandleForTest(ctx context.Context, pub publisher, d amqp.Delivery) {
	c.handle(ctx, pub, d)
}

func (c *Consumer) handle(ctx context.Context, pub publisher, d amqp.Delivery) {
	defer func() {
		if r := recover(); r != nil {
			c.logger.Error("poll panicked", "panic", r, "message_id", d.MessageId, "stack", string(debug.Stack()))
			consume.DeadLetter(ctx, pub, d, fmt.Errorf("panic: %v", r), c.logger)
		}
	}()

	poll, err := Decode(d.Body)
	if err != nil {
		c.logger.Warn("invalid trigger.poll", "error", err, "message_id", d.MessageId)
		consume.DeadLetter(ctx, pub, d, err, c.logger)
		return
	}

	trigger, ok := c.registry.Trigger(poll.Type)
	if !ok {
		consume.DeadLetter(ctx, pub, d, fmt.Errorf("unknown trigger %q", poll.Type), c.logger)
		return
	}
	nodeCtx, err := c.nodeContext(poll, trigger.Meta())
	if err != nil {
		consume.DeadLetter(ctx, pub, d, err, c.logger)
		return
	}

	pollCtx, cancel := context.WithTimeout(ctx, pollTimeout)
	defer cancel()
	events, cursor, err := trigger.Poll(pollCtx, nodeCtx, poll.Config, poll.CursorString())
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		c.logger.Warn("poll failed, scheduling retry via hook-service", "type", poll.Type, "error", err, "message_id", d.MessageId)
		consume.Ack(d, c.logger)
		return
	}

	polled := TriggerPolledData{
		SubscriptionID: poll.SubscriptionID,
		Version:        poll.Version,
		Cursor:         cursor,
		Events:         make([]TriggerPolledEvent, 0, len(events)),
	}
	for _, ev := range events {
		data := ev.Data
		if len(data) == 0 {
			data = json.RawMessage(`{}`)
		}
		polled.Events = append(polled.Events, TriggerPolledEvent{
			Key:        ev.Key,
			OccurredAt: ev.OccurredAt,
			Data:       data,
		})
	}
	env, err := message.New(TypeTriggerPolled, polled)
	if err != nil {
		consume.DeadLetter(ctx, pub, d, err, c.logger)
		return
	}
	body, err := json.Marshal(env)
	if err != nil {
		consume.DeadLetter(ctx, pub, d, err, c.logger)
		return
	}
	if err := pub.Publish(ctx, broker.ExchangeEvents, TypeTriggerPolled, false, amqp.Publishing{
		ContentType:  "application/json",
		DeliveryMode: amqp.Persistent,
		MessageId:    env.MessageID,
		Type:         TypeTriggerPolled,
		Body:         body,
	}); err != nil {
		c.logger.Error("publish trigger.polled failed", "error", err, "message_id", d.MessageId)
		return
	}
	consume.Ack(d, c.logger)
}

// TriggerPollData is the payload of a trigger.poll job.
type TriggerPollData struct {
	SubscriptionID int64           `json:"subscriptionId"`
	Version        int             `json:"version"`
	UserID         string          `json:"userId"`
	Type           string          `json:"type"`
	Config         json.RawMessage `json:"config"`
	ConnectionID   *string         `json:"connectionId,omitempty"`
	Cursor         *string         `json:"cursor,omitempty"`
}

func (d TriggerPollData) CursorString() string {
	if d.Cursor == nil {
		return ""
	}
	return *d.Cursor
}

// TriggerPolledEvent is one item in trigger.polled.
type TriggerPolledEvent struct {
	Key        string          `json:"key"`
	OccurredAt string          `json:"occurredAt"`
	Data       json.RawMessage `json:"data"`
}

// TriggerPolledData is published after a successful poll.
type TriggerPolledData struct {
	SubscriptionID int64                `json:"subscriptionId"`
	Version        int                  `json:"version"`
	Events         []TriggerPolledEvent `json:"events"`
	Cursor         string               `json:"cursor"`
}

// Decode validates a trigger.poll delivery.
func Decode(body []byte) (TriggerPollData, error) {
	env, err := message.Decode(body, TypeTriggerPoll)
	if err != nil {
		return TriggerPollData{}, err
	}
	var data TriggerPollData
	if err := json.Unmarshal(env.Data, &data); err != nil {
		return TriggerPollData{}, fmt.Errorf("invalid data: %w", err)
	}
	switch {
	case data.SubscriptionID < 1:
		return TriggerPollData{}, errors.New("subscriptionId must be at least 1")
	case data.Version < 1:
		return TriggerPollData{}, errors.New("version must be at least 1")
	case data.Type == "":
		return TriggerPollData{}, errors.New("missing type")
	case data.UserID == "":
		return TriggerPollData{}, errors.New("missing userId")
	case !message.IsObject(data.Config):
		return TriggerPollData{}, errors.New("config must be an object")
	}
	if _, err := uuid.Parse(data.UserID); err != nil {
		return TriggerPollData{}, fmt.Errorf("userId %q is not a uuid", data.UserID)
	}
	return data, nil
}

func (c *Consumer) nodeContext(poll TriggerPollData, meta sharednode.Meta) (sharednode.NodeContext, error) {
	nc := sharednode.NodeContext{
		UserID: poll.UserID,
		HTTP:   c.http,
		Log:    c.logger,
	}
	if meta.Requires == nil {
		return nc, nil
	}
	if poll.ConnectionID == nil || *poll.ConnectionID == "" {
		return nc, fmt.Errorf("trigger %q requires connectionId", meta.Type)
	}
	if c.tokens == nil {
		return nc, fmt.Errorf("connector not configured for trigger %q", meta.Type)
	}
	authretry.Bind(&nc, connectionCredentials{src: c.tokens, connID: *poll.ConnectionID, userID: poll.UserID})
	return nc, nil
}
