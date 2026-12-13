package catalog

import (
	"context"
	"encoding/json"
	"testing"

	amqp "github.com/rabbitmq/amqp091-go"

	"github.com/rayan-ouer/Area/backend/shared-node/nodes"
	"github.com/rayan-ouer/Area/backend/worker/internal/broker"
	"github.com/rayan-ouer/Area/backend/worker/internal/message"
)

type recorder struct {
	exchange, key string
	msg           amqp.Publishing
}

func (r *recorder) Publish(_ context.Context, exchange, key string, _ bool, msg amqp.Publishing) error {
	r.exchange, r.key, r.msg = exchange, key, msg
	return nil
}

func TestBuildIsTheRegistryCatalog(t *testing.T) {
	a, err := Build()
	if err != nil {
		t.Fatal(err)
	}
	r, err := nodes.Registry()
	if err != nil {
		t.Fatal(err)
	}
	want, err := r.ToCatalog()
	if err != nil {
		t.Fatal(err)
	}
	if a.Catalog.CatalogHash != want.CatalogHash {
		t.Errorf("hash %s, want %s", a.Catalog.CatalogHash, want.CatalogHash)
	}
	for _, locale := range nodes.Locales {
		labels := a.Translations[locale]
		for _, key := range a.Catalog.I18nKeys() {
			if labels[key] == "" {
				t.Errorf("%s: no label for %q", locale, key)
			}
		}
	}
}

// The message has the shape of doc/api/v0/catalog.asyncapi.yaml.
func TestAnnounce(t *testing.T) {
	a, err := Build()
	if err != nil {
		t.Fatal(err)
	}
	var r recorder
	if err := Announce(context.Background(), &r, a); err != nil {
		t.Fatal(err)
	}
	if r.exchange != broker.ExchangeEvents || r.key != "catalog.announced" {
		t.Errorf("published to %s/%s", r.exchange, r.key)
	}
	env, err := message.Decode(r.msg.Body, "catalog.announced")
	if err != nil {
		t.Fatal(err)
	}
	if r.msg.MessageId != env.MessageID {
		t.Errorf("AMQP message id %q, envelope %q", r.msg.MessageId, env.MessageID)
	}
	var data struct {
		Catalog struct {
			SchemaVersion string `json:"schemaVersion"`
			CatalogHash   string `json:"catalogHash"`
			Services      []any  `json:"services"`
		} `json:"catalog"`
		Translations map[string]map[string]string `json:"translations"`
	}
	if err := json.Unmarshal(env.Data, &data); err != nil {
		t.Fatal(err)
	}
	if data.Catalog.SchemaVersion != "1.0" || data.Catalog.CatalogHash != a.Catalog.CatalogHash || len(data.Catalog.Services) == 0 {
		t.Errorf("catalog = %+v", data.Catalog)
	}
	if data.Translations["fr"]["services.core.name"] == "" || data.Translations["en"]["services.core.name"] == "" {
		t.Errorf("translations = %v", data.Translations)
	}
}
