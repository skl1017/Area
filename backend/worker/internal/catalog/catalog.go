// Package catalog announces the catalog generated from the area-nodes
// registry (doc/api/v0/catalog.asyncapi.yaml).
package catalog

import (
	"context"
	"encoding/json"
	"fmt"

	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/shared-node/nodes"
	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

// Type is the event type, and its routing key on area.events.
const Type = "catalog.announced"

// Announced is the data of catalog.announced.
type Announced struct {
	Catalog sharednode.Catalog `json:"catalog"`
	// Translations are the labels by locale, then by i18n key.
	Translations map[string]map[string]string `json:"translations"`
}

// Build generates the catalog; it fails when a node declaration is invalid.
func Build() (Announced, error) {
	r, err := nodes.Registry()
	if err != nil {
		return Announced{}, fmt.Errorf("node registry: %w", err)
	}
	c, err := r.ToCatalog()
	if err != nil {
		return Announced{}, fmt.Errorf("catalog: %w", err)
	}
	t, err := nodes.Translations()
	if err != nil {
		return Announced{}, fmt.Errorf("translations: %w", err)
	}
	return Announced{Catalog: c, Translations: t}, nil
}

type publisher interface {
	Publish(ctx context.Context, exchange, key string, msg amqp.Publishing) error
}

// Announce publishes a in a catalog.announced envelope, with confirm.
func Announce(ctx context.Context, pub publisher, a Announced) error {
	env, err := message.New(Type, a)
	if err != nil {
		return err
	}
	body, err := json.Marshal(env)
	if err != nil {
		return err
	}
	return pub.Publish(ctx, broker.ExchangeEvents, Type, amqp.Publishing{
		MessageId: env.MessageID,
		Type:      Type,
		Body:      body,
	})
}
