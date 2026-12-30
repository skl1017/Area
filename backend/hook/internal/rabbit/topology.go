package rabbit

import (
	"fmt"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

const (
	QueueTriggerPoll    = "q.trigger.poll"
	QueueTriggerWebhook = "q.trigger.webhook"
	QueueHookEvents     = "q.hook.events"
)

var quorumArgs = amqp.Table{"x-queue-type": "quorum"}

type declarer interface {
	ExchangeDeclare(name, kind string, durable, autoDelete, internal, noWait bool, args amqp.Table) error
	QueueDeclare(name string, durable, autoDelete, exclusive, noWait bool, args amqp.Table) (amqp.Queue, error)
	QueueBind(name, key, exchange string, noWait bool, args amqp.Table) error
}

// DeclareExchanges declares area.events and area.jobs when missing.
func DeclareExchanges(ch declarer) error {
	if err := ch.ExchangeDeclare(
		messaging.ExchangeEvents, "topic", true, false, false, false, nil,
	); err != nil {
		return fmt.Errorf("declare %s: %w", messaging.ExchangeEvents, err)
	}
	if err := ch.ExchangeDeclare(
		messaging.ExchangeJobs, "direct", true, false, false, false, nil,
	); err != nil {
		return fmt.Errorf("declare %s: %w", messaging.ExchangeJobs, err)
	}
	return nil
}

// DeclareTopology declares exchanges, job and event queues used by hook-service.
func DeclareTopology(ch declarer) error {
	if err := DeclareExchanges(ch); err != nil {
		return err
	}
	if err := DeclareSharedRetryAndDLX(ch); err != nil {
		return err
	}

	if _, err := ch.QueueDeclare(QueueTriggerPoll, true, false, false, false, jobQueue()); err != nil {
		return fmt.Errorf("declare %s: %w", QueueTriggerPoll, err)
	}
	if err := ch.QueueBind(QueueTriggerPoll, messaging.RKTriggerPoll, messaging.ExchangeJobs, false, nil); err != nil {
		return fmt.Errorf("bind %s to %s: %w", QueueTriggerPoll, messaging.ExchangeJobs, err)
	}
	if err := BindConsumerDLXReturn(ch, QueueTriggerPoll); err != nil {
		return fmt.Errorf("bind %s dlx return: %w", QueueTriggerPoll, err)
	}

	if _, err := ch.QueueDeclare(QueueTriggerWebhook, true, false, false, false, jobQueue()); err != nil {
		return fmt.Errorf("declare %s: %w", QueueTriggerWebhook, err)
	}
	if err := ch.QueueBind(QueueTriggerWebhook, messaging.RKTriggerWebhook, messaging.ExchangeJobs, false, nil); err != nil {
		return fmt.Errorf("bind %s to %s: %w", QueueTriggerWebhook, messaging.ExchangeJobs, err)
	}
	if err := BindConsumerDLXReturn(ch, QueueTriggerWebhook); err != nil {
		return fmt.Errorf("bind %s dlx return: %w", QueueTriggerWebhook, err)
	}

	if _, err := ch.QueueDeclare(QueueHookEvents, true, false, false, false, quorumArgs); err != nil {
		return fmt.Errorf("declare %s: %w", QueueHookEvents, err)
	}
	for _, key := range []string{
		messaging.RKWorkflowActivated,
		messaging.RKWorkflowDeactivated,
		messaging.RKTriggerPolled,
	} {
		if err := ch.QueueBind(QueueHookEvents, key, messaging.ExchangeEvents, false, nil); err != nil {
			return fmt.Errorf("bind %s %s: %w", QueueHookEvents, key, err)
		}
	}
	if err := BindConsumerDLXReturn(ch, QueueHookEvents); err != nil {
		return fmt.Errorf("bind %s dlx return: %w", QueueHookEvents, err)
	}
	return nil
}
