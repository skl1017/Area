package broker

import (
	"context"
	"fmt"
	"sync"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
)

const (
	confirmTimeout = 10 * time.Second
	// returnBuffer holds the returns not yet read. Only late returns (of a
	// publish whose confirm timed out) can wait there: the reader of the
	// connection gives up on a full buffer after 5 s, so it never blocks.
	returnBuffer = 16
)

// Publisher publishes on its own channel, in confirm mode: a message counts as
// sent only once the broker has confirmed it. It is safe for concurrent use.
type Publisher struct {
	ch      *amqp.Channel
	returns chan amqp.Return
	done    chan struct{}

	// mandatory serializes the mandatory publishes, so a return read after a
	// confirm belongs to the publish that waited for it.
	mandatory sync.Mutex
}

// NewPublisher opens the confirm channel on conn.
func NewPublisher(conn *amqp.Connection) (*Publisher, error) {
	ch, err := conn.Channel()
	if err != nil {
		return nil, fmt.Errorf("open publish channel: %w", err)
	}
	if err := ch.Confirm(false); err != nil {
		_ = ch.Close()
		return nil, fmt.Errorf("enable publisher confirms: %w", err)
	}
	p := &Publisher{
		ch:      ch,
		returns: ch.NotifyReturn(make(chan amqp.Return, returnBuffer)),
		done:    make(chan struct{}),
	}
	closes := ch.NotifyClose(make(chan *amqp.Error, 1))
	go func() {
		for range closes {
		}
		close(p.done)
	}()
	return p, nil
}

// Done is closed once the channel is closed, by Close or by the broker: the
// Publisher can no longer publish and a new one is needed.
func (p *Publisher) Done() <-chan struct{} {
	return p.done
}

// Publish sends msg as a persistent JSON message and waits for the broker's
// confirm, at most confirmTimeout. When mandatory is set, a message that no
// queue receives is returned by the broker, and Publish fails even though the
// broker confirms it.
func (p *Publisher) Publish(ctx context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error {
	ctx, cancel := context.WithTimeout(ctx, confirmTimeout)
	defer cancel()

	msg.DeliveryMode = amqp.Persistent
	if msg.ContentType == "" {
		msg.ContentType = "application/json"
	}
	if mandatory {
		p.mandatory.Lock()
		defer p.mandatory.Unlock()
		// Returns of earlier publishes that timed out are not ours.
		p.takeReturn()
	}
	dc, err := p.ch.PublishWithDeferredConfirmWithContext(ctx, exchange, key, mandatory, false, msg)
	if err != nil {
		return fmt.Errorf("publish to %s/%s: %w", exchange, key, err)
	}
	ok, err := dc.WaitContext(ctx)
	if err != nil {
		return fmt.Errorf("confirm of %s/%s: %w", exchange, key, err)
	}
	if !ok {
		return fmt.Errorf("broker nacked the publish to %s/%s", exchange, key)
	}
	// The broker sends basic.return before basic.ack, and the reader of the
	// connection hands the return over before it handles the ack: if the
	// message was returned, it is already in the buffer.
	if mandatory {
		if r, returned := p.takeReturn(); returned {
			return fmt.Errorf("publish to %s/%s returned: %d %s", exchange, key, r.ReplyCode, r.ReplyText)
		}
	}
	return nil
}

// takeReturn empties the return buffer and gives the last return read.
func (p *Publisher) takeReturn() (amqp.Return, bool) {
	var last amqp.Return
	returned := false
	for {
		select {
		case r, ok := <-p.returns:
			if !ok {
				return last, returned
			}
			last, returned = r, true
		default:
			return last, returned
		}
	}
}

// Close closes the channel.
func (p *Publisher) Close() error {
	return p.ch.Close()
}
