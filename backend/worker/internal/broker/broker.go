// Package broker holds the single RabbitMQ connection of the Worker and
// re-dials it whenever it is lost: amqp091-go does not reconnect by itself.
package broker

import (
	"context"
	"errors"
	"log/slog"
	"sync"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"
)

const (
	dialTimeout = 5 * time.Second
	heartbeat   = 5 * time.Second
	minBackoff  = time.Second
	maxBackoff  = 30 * time.Second
)

// Session uses one connection: it declares what it needs, then blocks until
// the connection is lost (error) or ctx is done (nil).
type Session func(ctx context.Context, conn *amqp.Connection) error

// Client owns the connection; Run is its only writer.
type Client struct {
	url    string
	name   string
	logger *slog.Logger

	mu   sync.Mutex
	conn *amqp.Connection
}

// New returns a Client; nothing is dialed before Run. name shows in the
// RabbitMQ UI as the connection name.
func New(url, name string, logger *slog.Logger) *Client {
	return &Client{url: url, name: name, logger: logger}
}

// Run dials, runs session on the connection, and starts again with a capped
// exponential backoff each time the connection or the session fails. It
// returns once ctx is done and the last session has returned.
func (c *Client) Run(ctx context.Context, session Session) {
	backoff := minBackoff
	for {
		conn, err := c.dial()
		if err == nil {
			c.set(conn)
			c.logger.Info("rabbitmq connected")
			start := time.Now()
			err = session(ctx, conn)
			c.set(nil)
			_ = conn.Close()
			// A session that lived long enough was a working connection: the
			// next loss starts again from the shortest delay.
			if time.Since(start) > maxBackoff {
				backoff = minBackoff
			}
		}
		if ctx.Err() != nil {
			return
		}
		c.logger.Warn("rabbitmq unavailable, reconnecting", "error", err, "retry_in", backoff.String())
		select {
		case <-ctx.Done():
			return
		case <-time.After(backoff):
		}
		backoff = min(backoff*2, maxBackoff)
	}
}

func (c *Client) dial() (*amqp.Connection, error) {
	props := amqp.NewConnectionProperties()
	props.SetClientConnectionName(c.name)
	return amqp.DialConfig(c.url, amqp.Config{
		Dial:       amqp.DefaultDial(dialTimeout),
		Heartbeat:  heartbeat,
		Properties: props,
	})
}

func (c *Client) set(conn *amqp.Connection) {
	c.mu.Lock()
	defer c.mu.Unlock()
	c.conn = conn
}

// Ping reports whether the connection is open. It never dials: the health
// check must not open a second connection.
func (c *Client) Ping(context.Context) error {
	c.mu.Lock()
	defer c.mu.Unlock()
	if c.conn == nil || c.conn.IsClosed() {
		return errors.New("not connected to rabbitmq")
	}
	return nil
}
