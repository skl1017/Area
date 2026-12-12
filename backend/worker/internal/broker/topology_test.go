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

	wantExchanges := map[string]string{"area.jobs": "direct", "area.events": "topic", "area.dlx": "direct"}
	if !reflect.DeepEqual(r.exchanges, wantExchanges) {
		t.Errorf("exchanges = %v, want %v", r.exchanges, wantExchanges)
	}
	// The same arguments as run-service (app/topology.py), or RabbitMQ refuses
	// the second declaration with PRECONDITION_FAILED.
	quorumOnly := amqp.Table{"x-queue-type": "quorum"}
	for _, q := range []string{"q.workflow.run", "q.dead"} {
		if !reflect.DeepEqual(r.queues[q], quorumOnly) {
			t.Errorf("%s args = %v, want %v", q, r.queues[q], quorumOnly)
		}
	}
	if len(r.queues) != 2 {
		t.Errorf("queues = %v: the retry queues belong to T057", r.queues)
	}
	wantBindings := []string{
		"area.dlx/q.dead -> q.dead",
		"area.dlx/q.workflow.run -> q.workflow.run",
		"area.jobs/workflow.run -> q.workflow.run",
	}
	slices.Sort(r.bindings)
	if !slices.Equal(r.bindings, wantBindings) {
		t.Errorf("bindings = %v, want %v", r.bindings, wantBindings)
	}
}
