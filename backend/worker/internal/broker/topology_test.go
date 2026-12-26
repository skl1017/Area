package broker

import (
	"reflect"
	"slices"
	"testing"

	amqp "github.com/rabbitmq/amqp091-go"
)

type recorder struct {
	exchanges map[string]string
	queues    map[string]amqp.Table
	bindings  []string
}

func (r *recorder) ExchangeDeclare(name, kind string, durable, _, _, _ bool, _ amqp.Table) error {
	if !durable {
		r.exchanges[name] = "not durable"
		return nil
	}
	r.exchanges[name] = kind
	return nil
}

func (r *recorder) QueueDeclare(name string, durable, _, _, _ bool, args amqp.Table) (amqp.Queue, error) {
	if !durable {
		args = amqp.Table{"durable": false}
	}
	r.queues[name] = args
	return amqp.Queue{Name: name}, nil
}

func (r *recorder) QueueBind(name, key, exchange string, _ bool, _ amqp.Table) error {
	r.bindings = append(r.bindings, exchange+"/"+key+" -> "+name)
	return nil
}

func TestDeclare(t *testing.T) {
	r := &recorder{exchanges: map[string]string{}, queues: map[string]amqp.Table{}}
	if err := Declare(r); err != nil {
		t.Fatal(err)
	}

	wantExchanges := map[string]string{"area.jobs": "direct", "area.events": "topic", "area.retry": "direct", "area.dlx": "direct"}
	if !reflect.DeepEqual(r.exchanges, wantExchanges) {
		t.Errorf("exchanges = %v, want %v", r.exchanges, wantExchanges)
	}
	// The same arguments as run-service (app/topology.py), or RabbitMQ refuses
	// the second declaration with PRECONDITION_FAILED.
	quorumOnly := amqp.Table{"x-queue-type": "quorum"}
	if !reflect.DeepEqual(r.queues["q.dead"], quorumOnly) {
		t.Errorf("q.dead args = %v, want %v", r.queues["q.dead"], quorumOnly)
	}
	// Past the delivery limit, a job goes to q.dead instead of being dropped
	// (doc/api/v0/jobs.asyncapi.yaml).
	jobArgs := amqp.Table{
		"x-queue-type":              "quorum",
		"x-delivery-limit":          20,
		"x-dead-letter-exchange":    "area.dlx",
		"x-dead-letter-routing-key": "q.dead",
		"x-dead-letter-strategy":    "at-least-once",
		"x-overflow":                "reject-publish",
	}
	if !reflect.DeepEqual(r.queues["q.workflow.run"], jobArgs) {
		t.Errorf("q.workflow.run args = %v, want %v", r.queues["q.workflow.run"], jobArgs)
	}
	if !reflect.DeepEqual(r.queues["q.trigger.poll"], jobArgs) {
		t.Errorf("q.trigger.poll args = %v, want %v", r.queues["q.trigger.poll"], jobArgs)
	}
	// The same arguments as workflow-service (app/services/catalog_consumer.rb).
	if !reflect.DeepEqual(r.queues["q.workflow.catalog"], quorumOnly) {
		t.Errorf("q.workflow.catalog args = %v, want %v", r.queues["q.workflow.catalog"], quorumOnly)
	}
	// The retry ladder of ARCHITECTURE.md ("Retries et q.dead"), with the
	// arguments of run-service (app/topology.py): no dead-letter routing key,
	// so the message goes back to the queue named in its CC header.
	for name, ttl := range map[string]int{"q.retry.5s": 5_000, "q.retry.30s": 30_000, "q.retry.5m": 300_000} {
		want := amqp.Table{
			"x-queue-type":           "quorum",
			"x-message-ttl":          ttl,
			"x-dead-letter-exchange": "area.dlx",
			"x-dead-letter-strategy": "at-least-once",
			"x-overflow":             "reject-publish",
		}
		if !reflect.DeepEqual(r.queues[name], want) {
			t.Errorf("%s args = %v, want %v", name, r.queues[name], want)
		}
	}
	if !reflect.DeepEqual(r.queues["q.trigger.webhook"], jobArgs) {
		t.Errorf("q.trigger.webhook args = %v, want %v", r.queues["q.trigger.webhook"], jobArgs)
	}
	if len(r.queues) != 8 {
		t.Errorf("queues = %v", r.queues)
	}
	wantBindings := []string{
		"area.dlx/q.dead -> q.dead",
		"area.dlx/q.trigger.poll -> q.trigger.poll",
		"area.dlx/q.trigger.webhook -> q.trigger.webhook",
		"area.dlx/q.workflow.run -> q.workflow.run",
		"area.events/catalog.announced -> q.workflow.catalog",
		"area.jobs/trigger.poll -> q.trigger.poll",
		"area.jobs/trigger.webhook -> q.trigger.webhook",
		"area.jobs/workflow.run -> q.workflow.run",
		"area.retry/q.retry.30s -> q.retry.30s",
		"area.retry/q.retry.5m -> q.retry.5m",
		"area.retry/q.retry.5s -> q.retry.5s",
	}
	slices.Sort(r.bindings)
	if !slices.Equal(r.bindings, wantBindings) {
		t.Errorf("bindings = %v, want %v", r.bindings, wantBindings)
	}
}

func TestRetryQueue(t *testing.T) {
	for attempt, want := range map[int]string{1: "q.retry.5s", 2: "q.retry.30s", 3: "q.retry.5m"} {
		if got, ok := RetryQueue(attempt); !ok || got != want {
			t.Errorf("RetryQueue(%d) = %q, %v, want %q", attempt, got, ok, want)
		}
	}
	for _, attempt := range []int{0, 4, 9} {
		if got, ok := RetryQueue(attempt); ok {
			t.Errorf("RetryQueue(%d) = %q, want none", attempt, got)
		}
	}
}
