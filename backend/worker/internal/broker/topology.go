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
	ExchangeRetry  = "area.retry"
	ExchangeDLX    = "area.dlx"

	QueueWorkflowRun    = "q.workflow.run"
	KeyWorkflowRun      = "workflow.run"
	QueueTriggerPoll    = "q.trigger.poll"
	KeyTriggerPoll      = "trigger.poll"
	QueueTriggerWebhook = "q.trigger.webhook"
	KeyTriggerWebhook   = "trigger.webhook"
	QueueDead           = "q.dead"

	QueueRetry5s  = "q.retry.5s"
	QueueRetry30s = "q.retry.30s"
	QueueRetry5m  = "q.retry.5m"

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

// retryQueue holds a message for ttlMs, then dead-letters it on area.dlx with
// its routing keys, CC included: it goes back to the queue named in CC. There
// is no x-dead-letter-routing-key on purpose. Same arguments as run-service
// (app/topology.py).
func retryQueue(ttlMs int) amqp.Table {
	return amqp.Table{
		"x-queue-type":           "quorum",
		"x-message-ttl":          ttlMs,
		"x-dead-letter-exchange": ExchangeDLX,
		"x-dead-letter-strategy": "at-least-once",
		"x-overflow":             "reject-publish",
	}
}

// retryQueues is the delay queue of each received envelope attempt.
var retryQueues = map[int]string{1: QueueRetry5s, 2: QueueRetry30s, 3: QueueRetry5m}

// RetryQueue gives the delay queue of a message received with attempt, or
// false once its three retries are used: it then goes to q.dead.
func RetryQueue(attempt int) (string, bool) {
	q, ok := retryQueues[attempt]
	return q, ok
}

var exchanges = []exchange{
	{ExchangeJobs, amqp.ExchangeDirect},
	{ExchangeEvents, amqp.ExchangeTopic},
	{ExchangeRetry, amqp.ExchangeDirect},
	{ExchangeDLX, amqp.ExchangeDirect},
}

var queues = []queue{
	{QueueDead, quorum(), []binding{{ExchangeDLX, QueueDead}}},
	{QueueRetry5s, retryQueue(5_000), []binding{{ExchangeRetry, QueueRetry5s}}},
	{QueueRetry30s, retryQueue(30_000), []binding{{ExchangeRetry, QueueRetry30s}}},
	{QueueRetry5m, retryQueue(300_000), []binding{{ExchangeRetry, QueueRetry5m}}},
	{QueueWorkflowRun, jobQueue(), []binding{
		{ExchangeJobs, KeyWorkflowRun},
		// Return from the retry queues, which dead-letter on area.dlx with
		// the original queue in CC.
		{ExchangeDLX, QueueWorkflowRun},
	}},
	{QueueTriggerPoll, jobQueue(), []binding{
		{ExchangeJobs, KeyTriggerPoll},
		{ExchangeDLX, QueueTriggerPoll},
	}},
	{QueueTriggerWebhook, jobQueue(), []binding{
		{ExchangeJobs, KeyTriggerWebhook},
		{ExchangeDLX, QueueTriggerWebhook},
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
