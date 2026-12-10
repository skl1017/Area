package sharednode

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

type Meta struct {
	// Type is the stable identifier, "<service>.<name>", e.g. "github.create_issue".
	Type    string `json:"type"`
	Service string `json:"service"`
	Kind    Kind   `json:"kind"`
	// Version is bumped when inputs or outputs change.
	Version     int         `json:"version"`
	Cardinality Cardinality `json:"cardinality"`
	// Requires is nil when the node needs no connection.
	Requires *Requires `json:"requires,omitempty"`
}
