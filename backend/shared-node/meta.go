package sharednode

import "encoding/json"

type Kind string

const (
	KindTrigger   Kind = "trigger"
	KindReaction  Kind = "reaction"
	KindCondition Kind = "condition"
)

type Cardinality string

const (
	// CardinalityOne means Run returns exactly one U per T, in the same order.
	CardinalityOne Cardinality = "one"
	// CardinalityMany means the engine calls Run with one item at a time and the
	// result may hold 0 or N items, so every produced item keeps one parent.
	CardinalityMany Cardinality = "many"
)

type Requires struct {
	// Connection is the service id of the connection, e.g. "github".
	Connection string   `json:"connection"`
	Scopes     []string `json:"scopes"`
}

// Meta serializes to the node part of the catalog's CatalogNode. The registry
// adds inputs and outputs, and groups nodes by Service under CatalogService.
type Meta struct {
	// Type is the stable identifier, "<service>.<name>", e.g. "github.create_issue".
	Type string `json:"type"`
	// Service is not serialized: the catalog carries it as the CatalogService id.
	Service string `json:"-"`
	Kind    Kind   `json:"kind"`
	// Version is bumped when inputs or outputs change.
	Version     int         `json:"version"`
	Cardinality Cardinality `json:"cardinality"`
	// Requires is nil when the node needs no connection.
	Requires *Requires `json:"requires,omitempty"`
}

// NameKey and DescriptionKey are the i18n keys of the node, derived from
// Type: "<type>.name" and "<type>.description".
func (m Meta) NameKey() string        { return m.Type + ".name" }
func (m Meta) DescriptionKey() string { return m.Type + ".description" }

func (m Meta) MarshalJSON() ([]byte, error) {
	return json.Marshal(m.toJSON())
}

// metaFields has the fields of Meta but no MarshalJSON method, so that
// embedding it does not recurse.
type metaFields Meta

// metaJSON is the serialized shape of Meta, also embedded by CatalogNode.
type metaJSON struct {
	metaFields
	NameKey        string `json:"nameKey"`
	DescriptionKey string `json:"descriptionKey"`
}

func (m Meta) toJSON() metaJSON {
	return metaJSON{metaFields(m), m.NameKey(), m.DescriptionKey()}
}
