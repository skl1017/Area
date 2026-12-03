// Package broker holds a long-lived RabbitMQ connection that is re-dialed lazily.
package broker

import (
	"context"
	"errors"
	"fmt"
	"sync"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
)

// Client wraps a single AMQP connection guarded by a mutex.
type Client struct {
	url  string
	mu   sync.Mutex
	conn *amqp.Connection
}

// New returns a Client; no connection is opened until it is needed.
func New(url string) *Client {
	return &Client{url: url}
}

// Ping makes sure the connection is open, dialing it if needed.
func (c *Client) Ping(ctx context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()

	if c.conn != nil && !c.conn.IsClosed() {
		return nil
	}
	timeout := 2 * time.Second
	if dl, ok := ctx.Deadline(); ok {
		timeout = time.Until(dl)
	}
	conn, err := amqp.DialConfig(c.url, amqp.Config{
		Dial:      amqp.DefaultDial(timeout),
		Heartbeat: 5 * time.Second,
	})
	if err != nil {
		c.conn = nil
		return fmt.Errorf("dial rabbitmq: %w", err)
	}
	if err := ctx.Err(); err != nil {
		_ = conn.Close()
		return err
	}
	c.conn = conn
	return nil
}

// Close closes the connection if open.
func (c *Client) Close() error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.conn == nil || c.conn.IsClosed() {
		return nil
	}
	if err := c.conn.Close(); err != nil && !errors.Is(err, amqp.ErrClosed) {
		return err
	}
	return nil
}
