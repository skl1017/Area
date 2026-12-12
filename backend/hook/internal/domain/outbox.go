package domain

// OutboxMessage is a pending or published outbox row.
type OutboxMessage struct {
	ID         int64
	Exchange   string
	RoutingKey string
	Payload    []byte
}

// NewOutboxInsert builds an outbox row to insert (exchange, routing key, payload).
type NewOutboxInsert struct {
	Exchange   string
	RoutingKey string
	Payload    []byte
}
