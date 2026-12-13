// Package catalog announces the catalog generated from the area-nodes
// registry (doc/api/v0/catalog.asyncapi.yaml).
package catalog

import (
	"context"
	"encoding/json"
	"fmt"
	"log/slog"
	"time"

	amqp "github.com/rabbitmq/amqp091-go"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/shared-node/nodes"
	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

// Type is the event type, and its routing key on area.events.
const Type = broker.KeyCatalogAnnounced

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
	Publish(ctx context.Context, exchange, key string, mandatory bool, msg amqp.Publishing) error
}

// Announce publishes a in a catalog.announced envelope, with confirm. It is
// not mandatory: an event with no subscriber yet is not an error.
func Announce(ctx context.Context, pub publisher, a Announced) error {
	env, err := message.New(Type, a)
	if err != nil {
		return err
	}
	body, err := json.Marshal(env)
	if err != nil {
		return err
	}
	return pub.Publish(ctx, broker.ExchangeEvents, Type, false, amqp.Publishing{
		MessageId: env.MessageID,
		Type:      Type,
		Body:      body,
	})
}

// Delays between two announce attempts.
const (
	minRetry = 5 * time.Second
	maxRetry = time.Minute
)

// AnnounceUntilDone announces a, and retries with a capped backoff until it is
// confirmed or ctx is done. It never stops the Worker from consuming jobs: a
// late catalog delays the builder, a stopped consumer delays every run.
func AnnounceUntilDone(ctx context.Context, pub publisher, a Announced, logger *slog.Logger) {
	delay := minRetry
	for {
		err := Announce(ctx, pub, a)
		if err == nil {
			logger.Info("catalog announced", "catalog_hash", a.Catalog.CatalogHash)
			return
		}
		if ctx.Err() != nil {
			return
		}
		logger.Warn("catalog announce failed", "error", err, "retry_in", delay.String())
		select {
		case <-ctx.Done():
			return
		case <-time.After(delay):
		}
		delay = min(delay*2, maxRetry)
	}
}
