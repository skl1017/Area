package polls

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"fmt"
	"net/http"
	"runtime/debug"

	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/consume"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

const TypeTriggerWebhook = "trigger.webhook"

// RunWebhook consumes q.trigger.webhook until ctx is cancelled or the broker is lost.
func (c *Consumer) RunWebhook(ctx context.Context, conn *amqp.Connection, pub publisher) error {
	p := consume.Parallel{
		Queue:     broker.QueueTriggerWebhook,
		Prefetch:  consume.DefaultPrefetch,
		TagPrefix: "trigger-webhook",
		Logger:    c.logger,
	}
	return p.Run(ctx, conn, pub, func(jobCtx context.Context, pub publisher, d amqp.Delivery) {
		c.handleWebhook(jobCtx, pub, d)
	})
}

// HandleWebhookForTest exposes one webhook delivery handler for unit tests.
func (c *Consumer) HandleWebhookForTest(ctx context.Context, pub publisher, d amqp.Delivery) {
	c.handleWebhook(ctx, pub, d)
}

func (c *Consumer) handleWebhook(ctx context.Context, pub publisher, d amqp.Delivery) {
	defer func() {
		if r := recover(); r != nil {
			c.logger.Error("webhook trigger panicked", "panic", r, "message_id", d.MessageId, "stack", string(debug.Stack()))
			consume.DeadLetter(ctx, pub, d, fmt.Errorf("panic: %v", r), c.logger)
		}
	}()

	job, err := DecodeWebhook(d.Body)
	if err != nil {
		c.logger.Warn("invalid trigger.webhook", "error", err, "message_id", d.MessageId)
		consume.DeadLetter(ctx, pub, d, err, c.logger)
		return
	}

	trigger, ok := c.registry.WebhookTrigger(job.Type)
	if !ok {
		consume.DeadLetter(ctx, pub, d, fmt.Errorf("unknown webhook trigger %q", job.Type), c.logger)
		return
	}
	nodeCtx, err := c.nodeContext(job.triggerPollFields(), trigger.Meta())
	if err != nil {
		consume.DeadLetter(ctx, pub, d, err, c.logger)
		return
	}

	webhookCtx, cancel := context.WithTimeout(ctx, pollTimeout)
	defer cancel()
	events, err := trigger.ParseWebhook(webhookCtx, nodeCtx, job.Config, sharednode.RawRequest{
		Headers: job.HTTPHeaders(),
		Body:    job.RawBody,
	})
	if err != nil {
		if ctx.Err() != nil {
			return
		}
		if sharednode.IsRetryable(err) && consume.Retry(ctx, pub, d, broker.QueueTriggerWebhook, err, c.logger) {
			return
		}
		c.logger.Warn("webhook parse failed for good", "type", job.Type, "error", err, "message_id", d.MessageId)
		consume.DeadLetter(ctx, pub, d, err, c.logger)
		return
	}

	polled := TriggerPolledData{
		SubscriptionID: job.SubscriptionID,
		Version:        job.Version,
		Cursor:         "",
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

// TriggerWebhookData is the payload of a trigger.webhook job.
type TriggerWebhookData struct {
	SubscriptionID int64             `json:"subscriptionId"`
	Version        int               `json:"version"`
	UserID         string            `json:"userId"`
	Type           string            `json:"type"`
	Config         json.RawMessage   `json:"config"`
	Headers        map[string]string `json:"headers"`
	Body           string            `json:"body"`
	RawBody        []byte            `json:"-"`
}

func (d TriggerWebhookData) triggerPollFields() TriggerPollData {
	return TriggerPollData{
		SubscriptionID: d.SubscriptionID,
		Version:        d.Version,
		UserID:         d.UserID,
		Type:           d.Type,
		Config:         d.Config,
	}
}

func (d TriggerWebhookData) HTTPHeaders() http.Header {
	h := make(http.Header, len(d.Headers))
	for k, v := range d.Headers {
		h.Set(k, v)
	}
	return h
}

// DecodeWebhook validates a trigger.webhook delivery.
func DecodeWebhook(body []byte) (TriggerWebhookData, error) {
	env, err := message.Decode(body, TypeTriggerWebhook)
	if err != nil {
		return TriggerWebhookData{}, err
	}
	var data TriggerWebhookData
	if err := json.Unmarshal(env.Data, &data); err != nil {
		return TriggerWebhookData{}, fmt.Errorf("invalid data: %w", err)
	}
	if err := validateTriggerJobFields(data.triggerPollFields()); err != nil {
		return TriggerWebhookData{}, err
	}
	if data.Headers == nil {
		return TriggerWebhookData{}, errors.New("missing headers")
	}
	if data.Body == "" {
		return TriggerWebhookData{}, errors.New("missing body")
	}
	raw, err := base64.StdEncoding.DecodeString(data.Body)
	if err != nil {
		return TriggerWebhookData{}, fmt.Errorf("body is not valid base64: %w", err)
	}
	data.RawBody = raw
	return data, nil
}
