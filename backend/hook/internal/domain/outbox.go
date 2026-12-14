package domain

// OutboxMessage is a pending or published outbox row.
type OutboxMessage struct {
	ID           int64
	Exchange     string
	RoutingKey   string
	Payload      []byte
	ExpirationMs int64
}

// NewOutboxInsert builds an outbox row to insert (exchange, routing key, payload).
// ExpirationMs is the per-message TTL in milliseconds; zero means the broker keeps the message.
type NewOutboxInsert struct {
	Exchange     string
	RoutingKey   string
	Payload      []byte
	ExpirationMs int64
}
