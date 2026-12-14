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

	QueueWorkflowRun = "q.workflow.run"
	KeyWorkflowRun   = "workflow.run"
	QueueDead        = "q.dead"

	// QueueWorkflowCatalog is consumed by workflow-service. The Worker declares
	// it too, so that the catalog announced before workflow-service first
	// starts is kept instead of dropped (doc/api/v0/catalog.asyncapi.yaml).
	QueueWorkflowCatalog = "q.workflow.catalog"
	KeyCatalogAnnounced  = "catalog.announced"

	// QueueRunEvents is consumed by run-service, declared here for the same
	// reason as QueueWorkflowCatalog (doc/api/v0/run.asyncapi.yaml).
	QueueRunEvents = "q.run.events"
	KeyRunEvents   = "run.#"
)

// retryQueues are the delays of the retry ladder, by envelope attempt.
var retryQueues = []struct {
	name string
	ttl  int
}{
	{"q.retry.5s", 5_000},
	{"q.retry.30s", 30_000},
	{"q.retry.5m", 300_000},
}

// RetryQueue gives the delay queue of a message that failed on its attempt-th
// delivery, or false once the retries are exhausted: it goes to q.dead.
func RetryQueue(attempt int) (string, bool) {
	if attempt < 1 || attempt > len(retryQueues) {
		return "", false
	}
	return retryQueues[attempt-1].name, true
}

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

// retryQueue holds a message for ttl milliseconds, then dead-letters it on
// area.dlx with its own routing keys: the CC of the retry is the queue it
// returns to. Same arguments as run-service (app/topology.py).
func retryQueue(ttl int) amqp.Table {
	return amqp.Table{
		"x-queue-type":           "quorum",
		"x-message-ttl":          ttl,
		"x-dead-letter-exchange": ExchangeDLX,
		"x-dead-letter-strategy": "at-least-once",
		"x-overflow":             "reject-publish",
	}
}

var exchanges = []exchange{
	{ExchangeJobs, amqp.ExchangeDirect},
	{ExchangeEvents, amqp.ExchangeTopic},
	{ExchangeRetry, amqp.ExchangeDirect},
	{ExchangeDLX, amqp.ExchangeDirect},
}

var queues = func() []queue {
	qs := []queue{
		{QueueDead, quorum(), []binding{{ExchangeDLX, QueueDead}}},
		{QueueWorkflowRun, jobQueue(), []binding{
			{ExchangeJobs, KeyWorkflowRun},
			{ExchangeDLX, QueueWorkflowRun},
		}},
		// Same arguments as workflow-service (app/services/catalog_consumer.rb).
		{QueueWorkflowCatalog, quorum(), []binding{{ExchangeEvents, KeyCatalogAnnounced}}},
		// Same arguments as run-service (app/topology.py).
		{QueueRunEvents, quorum(), []binding{
			{ExchangeEvents, KeyRunEvents},
			{ExchangeDLX, QueueRunEvents},
		}},
	}
	for _, r := range retryQueues {
		qs = append(qs, queue{r.name, retryQueue(r.ttl), []binding{{ExchangeRetry, r.name}}})
	}
	return qs
}()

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
