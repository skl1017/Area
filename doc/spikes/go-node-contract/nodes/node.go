// Package nodes is a spike of the area-nodes contract in Go.
package nodes

import (
	"context"
	"fmt"
)

// Kind of a node in the catalogue.
type Kind string

const (
	KindTrigger   Kind = "trigger"
	KindReaction  Kind = "reaction"
	KindCondition Kind = "condition"
)

// Requires declares the connection and OAuth2 scopes a node needs.
type Requires struct {
	Service string   `json:"service"`
	Scopes  []string `json:"scopes,omitempty"`
}

// Meta describes a node type.
type Meta struct {
	Type        string    `json:"type"`
	Service     string    `json:"service"`
	Kind        Kind      `json:"kind"`
	Version     int       `json:"version"`
	Cardinality string    `json:"cardinality"` // "one" or "many"
	Requires    *Requires `json:"requires,omitempty"`
}

// Context is what a node receives at construction: one instance per run.
type Context struct {
	Ctx         context.Context
	RunID       string
	Credentials map[string]string
	HTTP        HTTPDoer
}

// HTTPDoer lets tests inject a fake client.
type HTTPDoer interface {
	Post(url string, body any) (status int, err error)
}

// Node is the typed contract every Action / REAction implements.
// T is one input item once templates are resolved, U one published item.
type Node[T, U any] interface {
	Meta() Meta
	Run(items []T) ([]U, error)
}

// TriggerEvent is one detected occurrence.
type TriggerEvent[U any] struct {
	Key  string // event_key used for deduplication
	Data U
}

// TriggerNode detects Actions by polling.
type TriggerNode[T, U any] interface {
	Meta() Meta
	Poll(config T, cursor string) (events []TriggerEvent[U], next string, err error)
}

// DynamicOutputs is implemented by nodes whose published keys depend on the
// instance configuration (AI-NODE criterion 8).
type DynamicOutputs[T any] interface {
	OutputsFor(config T) []Field
}

// NodeError is raised, never returned inside U.
type NodeError struct {
	Code      string
	Message   string
	Retryable bool
}

func (e *NodeError) Error() string { return fmt.Sprintf("%s: %s", e.Code, e.Message) }

// File is the representation of a non-text payload passed between nodes:
// a reference to a stored object, never the bytes themselves (AI-MULTIMODAL).
type File struct {
	Ref      string `json:"ref"`
	MimeType string `json:"mimeType"`
	Size     int64  `json:"size"`
}
