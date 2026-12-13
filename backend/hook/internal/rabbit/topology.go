package rabbit

import (
	"fmt"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
)

var quorumArgs = amqp.Table{"x-queue-type": "quorum"}

// DeclareExchanges declares area.events and area.jobs when missing.
func DeclareExchanges(ch *amqp.Channel) error {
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
func DeclareTopology(ch *amqp.Channel) error {
	if err := DeclareExchanges(ch); err != nil {
		return err
	}
	if err := DeclareSharedRetryAndDLX(ch); err != nil {
		return err
	}

	if _, err := ch.QueueDeclare("q.trigger.poll", true, false, false, false, quorumArgs); err != nil {
		return fmt.Errorf("declare q.trigger.poll: %w", err)
	}
	if err := ch.QueueBind("q.trigger.poll", messaging.RKTriggerPoll, messaging.ExchangeJobs, false, nil); err != nil {
		return fmt.Errorf("bind q.trigger.poll: %w", err)
	}

	if _, err := ch.QueueDeclare("q.hook.events", true, false, false, false, quorumArgs); err != nil {
		return fmt.Errorf("declare q.hook.events: %w", err)
	}
	for _, key := range []string{
		messaging.RKWorkflowActivated,
		messaging.RKWorkflowDeactivated,
		messaging.RKTriggerPolled,
	} {
		if err := ch.QueueBind("q.hook.events", key, messaging.ExchangeEvents, false, nil); err != nil {
			return fmt.Errorf("bind q.hook.events %s: %w", key, err)
		}
	}
	if err := BindConsumerDLXReturn(ch, "q.hook.events"); err != nil {
		return fmt.Errorf("bind q.hook.events dlx return: %w", err)
	}
	return nil
}
