package rabbit

import (
	"reflect"
	"slices"
	"testing"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/hook/internal/messaging"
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

func TestDeclareTopologyJobQueues(t *testing.T) {
	r := &recorder{exchanges: map[string]string{}, queues: map[string]amqp.Table{}}
	if err := DeclareTopology(r); err != nil {
		t.Fatal(err)
	}

	if !reflect.DeepEqual(r.queues[QueueTriggerPoll], jobQueue()) {
		t.Errorf("%s args = %v, want %v", QueueTriggerPoll, r.queues[QueueTriggerPoll], jobQueue())
	}
	if !reflect.DeepEqual(r.queues[QueueTriggerWebhook], jobQueue()) {
		t.Errorf("%s args = %v, want %v", QueueTriggerWebhook, r.queues[QueueTriggerWebhook], jobQueue())
	}
	quorumOnly := amqp.Table{"x-queue-type": "quorum"}
	if !reflect.DeepEqual(r.queues[QueueHookEvents], quorumOnly) {
		t.Errorf("%s args = %v, want %v", QueueHookEvents, r.queues[QueueHookEvents], quorumOnly)
	}

	slices.Sort(r.bindings)
	if !slices.Contains(r.bindings, ExchangeDLX+"/"+QueueTriggerPoll+" -> "+QueueTriggerPoll) {
		t.Errorf("missing DLX return bind for %s; bindings = %v", QueueTriggerPoll, r.bindings)
	}
	if !slices.Contains(r.bindings, messaging.ExchangeJobs+"/"+messaging.RKTriggerPoll+" -> "+QueueTriggerPoll) {
		t.Errorf("missing jobs bind for %s; bindings = %v", QueueTriggerPoll, r.bindings)
	}
	if !slices.Contains(r.bindings, ExchangeDLX+"/"+QueueTriggerWebhook+" -> "+QueueTriggerWebhook) {
		t.Errorf("missing DLX return bind for %s; bindings = %v", QueueTriggerWebhook, r.bindings)
	}
	if !slices.Contains(r.bindings, messaging.ExchangeJobs+"/"+messaging.RKTriggerWebhook+" -> "+QueueTriggerWebhook) {
		t.Errorf("missing jobs bind for %s; bindings = %v", QueueTriggerWebhook, r.bindings)
	}
}
