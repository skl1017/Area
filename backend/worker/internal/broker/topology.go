package broker

import (
	"fmt"

	amqp "github.com/rabbitmq/amqp091-go"
)

// Names of the AREA topology (ARCHITECTURE.md, "Topologie" and "Retries et
// q.dead"). On area.dlx the routing key is the name of the target queue.
const (
	ExchangeJobs   = "area.jobs"
	ExchangeEvents = "area.events"
	ExchangeDLX    = "area.dlx"

	QueueWorkflowRun = "q.workflow.run"
	KeyWorkflowRun   = "workflow.run"
	QueueTriggerPoll = "q.trigger.poll"
	KeyTriggerPoll   = "trigger.poll"
	QueueDead        = "q.dead"

	// QueueWorkflowCatalog is consumed by workflow-service. The Worker declares
	// it too, so that the catalog announced before workflow-service first
	// starts is kept instead of dropped (doc/api/v0/catalog.asyncapi.yaml).
	QueueWorkflowCatalog = "q.workflow.catalog"
	KeyCatalogAnnounced  = "catalog.announced"
)

type exchange struct{ name, kind string }

type binding struct{ exchange, key string }

type queue struct {
	name     string
	args     amqp.Table
	bindings []binding
}

// The arguments of a queue must be exactly those every other service declares
// (run-service declares q.dead too), or RabbitMQ refuses with PRECONDITION_FAILED.
func quorum() amqp.Table { return amqp.Table{"x-queue-type": "quorum"} }

// DeliveryLimit is the number of deliveries of a job after which the broker
// stops requeueing it: it is the RabbitMQ 4 default, written down here.
const DeliveryLimit = 20

// jobQueue is a quorum queue whose jobs past DeliveryLimit (a job that keeps
// crashing its Worker, for instance) go to q.dead instead of being dropped.
// Without the last two arguments, a quorum queue dead-letters at most once.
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

var exchanges = []exchange{
	{ExchangeJobs, amqp.ExchangeDirect},
	{ExchangeEvents, amqp.ExchangeTopic},
	{ExchangeDLX, amqp.ExchangeDirect},
}

var queues = []queue{
	{QueueDead, quorum(), []binding{{ExchangeDLX, QueueDead}}},
	{QueueWorkflowRun, jobQueue(), []binding{
		{ExchangeJobs, KeyWorkflowRun},
		// Return from the retry queues (T057), which dead-letter on area.dlx
		// with the original queue as routing key.
		{ExchangeDLX, QueueWorkflowRun},
	}},
	{QueueTriggerPoll, jobQueue(), []binding{
		{ExchangeJobs, KeyTriggerPoll},
		{ExchangeDLX, QueueTriggerPoll},
	}},
	// Same arguments as workflow-service (app/services/catalog_consumer.rb).
	{QueueWorkflowCatalog, quorum(), []binding{{ExchangeEvents, KeyCatalogAnnounced}}},
}

// declarer is the part of *amqp.Channel that Declare uses.
type declarer interface {
	ExchangeDeclare(name, kind string, durable, autoDelete, internal, noWait bool, args amqp.Table) error
	QueueDeclare(name string, durable, autoDelete, exclusive, noWait bool, args amqp.Table) (amqp.Queue, error)
	QueueBind(name, key, exchange string, noWait bool, args amqp.Table) error
}

// Declare creates what the Worker consumes and publishes to. It is
// idempotent: every replica calls it on every connection.
func Declare(ch declarer) error {
	for _, e := range exchanges {
		if err := ch.ExchangeDeclare(e.name, e.kind, true, false, false, false, nil); err != nil {
			return fmt.Errorf("declare exchange %s: %w", e.name, err)
		}
	}
	for _, q := range queues {
		if _, err := ch.QueueDeclare(q.name, true, false, false, false, q.args); err != nil {
			return fmt.Errorf("declare queue %s: %w", q.name, err)
		}
		for _, b := range q.bindings {
			if err := ch.QueueBind(q.name, b.key, b.exchange, false, nil); err != nil {
				return fmt.Errorf("bind %s to %s/%s: %w", q.name, b.exchange, b.key, err)
			}
		}
	}
	return nil
}
