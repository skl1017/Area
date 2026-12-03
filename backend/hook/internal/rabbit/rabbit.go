// Package rabbit holds the long-lived RabbitMQ connection, re-dialed lazily.
package rabbit

import (
	"context"
	"fmt"
	"sync"

	amqp "github.com/rabbitmq/amqp091-go"
)

// Conn is a mutex-guarded AMQP connection that is re-dialed when closed.
type Conn struct {
	url  string
	mu   sync.Mutex
	conn *amqp.Connection
}

// New returns a Conn without dialing.
func New(url string) *Conn {
	return &Conn{url: url}
}

// Get returns the open connection, dialing if there is none or it was closed.
func (c *Conn) Get(ctx context.Context) (*amqp.Connection, error) {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.conn != nil && !c.conn.IsClosed() {
		return c.conn, nil
	}
	type result struct {
		conn *amqp.Connection
		err  error
	}
	ch := make(chan result, 1)
	go func() {
		conn, err := amqp.Dial(c.url)
		ch <- result{conn, err}
	}()
	select {
	case r := <-ch:
		if r.err != nil {
			return nil, fmt.Errorf("dial rabbitmq: %w", r.err)
		}
		c.conn = r.conn
		return c.conn, nil
	case <-ctx.Done():
		// Do not leak a connection that completes after the deadline.
		go func() {
			if r := <-ch; r.err == nil {
				_ = r.conn.Close()
			}
		}()
		return nil, fmt.Errorf("dial rabbitmq: %w", ctx.Err())
	}
}

// Ping reports whether the connection is open, dialing if needed.
func (c *Conn) Ping(ctx context.Context) error {
	_, err := c.Get(ctx)
	return err
}

// Close closes the connection if open.
func (c *Conn) Close() {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.conn != nil {
		_ = c.conn.Close()
	}
}
