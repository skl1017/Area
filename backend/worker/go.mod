module github.com/rayan-ouer/Area/backend/worker

go 1.27

require (
	github.com/google/uuid v1.6.0
	github.com/rabbitmq/amqp091-go v1.17.0
	github.com/rayan-ouer/Area/backend/serviceauth v0.0.0
	github.com/rayan-ouer/Area/backend/shared-node v0.0.0
	golang.org/x/oauth2 v0.38.0
)

// shared-node and serviceauth live in this repository: no version is ever published.
replace (
	github.com/rayan-ouer/Area/backend/serviceauth => ../serviceauth
	github.com/rayan-ouer/Area/backend/shared-node => ../shared-node
)
