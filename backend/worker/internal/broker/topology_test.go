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
	// The same arguments as workflow-service (app/services/catalog_consumer.rb).
	if !reflect.DeepEqual(r.queues["q.workflow.catalog"], quorumOnly) {
		t.Errorf("q.workflow.catalog args = %v, want %v", r.queues["q.workflow.catalog"], quorumOnly)
	}
	// The same arguments as run-service (app/topology.py).
	if !reflect.DeepEqual(r.queues["q.run.events"], quorumOnly) {
		t.Errorf("q.run.events args = %v, want %v", r.queues["q.run.events"], quorumOnly)
	}
	for name, ttl := range map[string]int{"q.retry.5s": 5000, "q.retry.30s": 30000, "q.retry.5m": 300000} {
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
	if len(r.queues) != 7 {
		t.Errorf("queues = %v", r.queues)
	}
	wantBindings := []string{
		"area.dlx/q.dead -> q.dead",
		"area.dlx/q.run.events -> q.run.events",
		"area.dlx/q.workflow.run -> q.workflow.run",
		"area.events/catalog.announced -> q.workflow.catalog",
		"area.events/run.# -> q.run.events",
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
	want := map[int]string{1: "q.retry.5s", 2: "q.retry.30s", 3: "q.retry.5m"}
	for attempt := 0; attempt <= 5; attempt++ {
		got, ok := RetryQueue(attempt)
		if got != want[attempt] || ok != (want[attempt] != "") {
			t.Errorf("RetryQueue(%d) = %q, %v", attempt, got, ok)
		}
	}
}
