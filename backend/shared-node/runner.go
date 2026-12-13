package sharednode

import (
	"bytes"
	"context"
	"encoding/json"
	"fmt"
)

type runFunc func(ctx context.Context, nc NodeContext, items []map[string]any, dryRun bool) ([]map[string]any, error)

// Runner executes a registered reaction or condition on items in their JSON
// form, the form templates resolve to and later nodes reference.
type Runner struct {
	Meta   Meta
	Inputs []Input
	run    runFunc
}

// Lookup returns the Runner of a reaction or condition; triggers have none.
func (r *Registry) Lookup(nodeType string) (Runner, bool) {
	e, ok := r.nodes[nodeType]
	if !ok || e.run == nil {
		return Runner{}, false
	}
	return Runner{Meta: e.meta, Inputs: e.inputs, run: e.run}, true
}

// Run builds one instance with nc and calls its Run, or DryRun.
func (x Runner) Run(ctx context.Context, nc NodeContext, items []map[string]any, dryRun bool) ([]map[string]any, error) {
	out, err := x.run(ctx, nc, items, dryRun)
	if err != nil {
		return nil, err
	}
	if x.Meta.Cardinality == CardinalityOne && len(out) != len(items) {
		return nil, NewError(CodeInvalidOutput, fmt.Sprintf("%d items in, %d out", len(items), len(out)), false)
	}
	return out, nil
}

func runnerOf[T, U any](factory func(NodeContext) Node[T, U]) runFunc {
	return func(ctx context.Context, nc NodeContext, items []map[string]any, dryRun bool) ([]map[string]any, error) {
		in := make([]T, len(items))
		for i, item := range items {
			if err := convert(item, &in[i]); err != nil {
				return nil, &NodeError{Code: CodeInvalidInput, Message: fmt.Sprintf("item %d", i), Err: err}
			}
		}
		n := factory(nc)
		call := n.Run
		if dryRun {
			call = n.DryRun
		}
		out, err := call(ctx, in)
		if err != nil {
			return nil, err
		}
		published := make([]map[string]any, len(out))
		for i, u := range out {
			if err := convert(u, &published[i]); err != nil || published[i] == nil {
				return nil, NewError(CodeInvalidOutput, fmt.Sprintf("item %d is not an object", i), false)
			}
		}
		return published, nil
	}
}

// convert goes through JSON, numbers as json.Number so long ids keep every digit.
func convert(src, dst any) error {
	b, err := json.Marshal(src)
	if err != nil {
		return err
	}
	d := json.NewDecoder(bytes.NewReader(b))
	d.UseNumber()
	return d.Decode(dst)
}
