package sharednode

import "context"

// Node is the contract of every Action / REAction and of the condition.
//
// T is one input item once templates are resolved, U one published item;
// their struct tags declare the inputs and outputs (see InputsOf, OutputsOf).
//
//   - With CardinalityOne, Run returns exactly one U per T, in the same order.
//   - With CardinalityMany, the engine passes one item at a time and Run may
//     return 0 or N items.
//   - An empty result stops the branch for that item, without error.
//   - A failure is returned as a *NodeError, never inside []U.
//
// DryRun replaces Run when the run is in test mode (started from the
// builder). It follows the same rules but has no effect: it never calls the
// provider and returns plausible items of the shape Run would publish, so the
// following nodes can be tested. A node without side effects, such as the
// condition, returns Run.
type Node[T, U any] interface {
	Meta() Meta
	Run(ctx context.Context, items []T) ([]U, error)
	DryRun(ctx context.Context, items []T) ([]U, error)
}

// DynamicOutputs is implemented by a node whose published keys depend on the
// instance configuration, e.g. an AI extraction that publishes one key per
// field the user asks for. It replaces the outputs derived from U.
type DynamicOutputs[T any] interface {
	OutputsFor(config T) ([]Output, error)
}

// OptionsProvider is implemented by a node whose inputs tagged `options` take
// values fetched from the provider, e.g. the user's GitHub repositories.
type OptionsProvider interface {
	Options(ctx context.Context, field string) ([]Choice, error)
}

// Choice is one value offered by an OptionsProvider.
type Choice struct {
	Value string `json:"value"`
	// Label is shown as is: it comes from the provider, it is not an i18n key.
	Label string `json:"label"`
}
