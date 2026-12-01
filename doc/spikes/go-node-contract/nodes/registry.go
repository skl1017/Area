package nodes

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"reflect"
	"sort"
	"strings"
)

// Field is an input or output declaration, derived from struct tags.
type Field struct {
	Key         string `json:"key"`
	Type        string `json:"type"`
	Required    bool   `json:"required,omitempty"`
	Templatable bool   `json:"templatable,omitempty"`
	Secret      bool   `json:"secret,omitempty"`
	LabelKey    string `json:"labelKey"`
}

// Erased is what the registry stores: Go cannot keep Node[T,U] with
// different T, U in one map, so each node is wrapped behind JSON.
type Erased interface {
	Meta() Meta
	Inputs() []Field
	Outputs(config json.RawMessage) ([]Field, error)
	Run(ctx Context, items []json.RawMessage) ([]json.RawMessage, error)
	Poll(ctx Context, config json.RawMessage, cursor string) ([]json.RawMessage, []string, string, error)
}

type Registry struct{ nodes map[string]Erased }

func NewRegistry() *Registry { return &Registry{nodes: map[string]Erased{}} }

func (r *Registry) add(e Erased) {
	t := e.Meta().Type
	if _, dup := r.nodes[t]; dup {
		panic("duplicate node type " + t)
	}
	r.nodes[t] = e
}

func (r *Registry) Get(t string) (Erased, bool) { e, ok := r.nodes[t]; return e, ok }

// Register adds an action / reaction. The factory builds one instance per run.
func Register[T, U any](r *Registry, factory func(Context) Node[T, U]) {
	r.add(&erasedNode[T, U]{factory: factory, meta: factory(Context{}).Meta()})
}

// RegisterTrigger adds a polling trigger.
func RegisterTrigger[T, U any](r *Registry, factory func(Context) TriggerNode[T, U]) {
	r.add(&erasedTrigger[T, U]{factory: factory, meta: factory(Context{}).Meta()})
}

type erasedNode[T, U any] struct {
	factory func(Context) Node[T, U]
	meta    Meta
}

func (e *erasedNode[T, U]) Meta() Meta      { return e.meta }
func (e *erasedNode[T, U]) Inputs() []Field { return fieldsOf[T]() }
func (e *erasedNode[T, U]) Outputs(cfg json.RawMessage) ([]Field, error) {
	return outputsOf[T, U](e.factory(Context{}), cfg)
}

func (e *erasedNode[T, U]) Run(ctx Context, raw []json.RawMessage) ([]json.RawMessage, error) {
	items := make([]T, len(raw))
	for i, r := range raw {
		if err := json.Unmarshal(r, &items[i]); err != nil {
			return nil, &NodeError{Code: "INVALID_INPUT", Message: err.Error()}
		}
	}
	out, err := e.factory(ctx).Run(items)
	if err != nil {
		return nil, err
	}
	return marshalAll(out)
}

func (e *erasedNode[T, U]) Poll(Context, json.RawMessage, string) ([]json.RawMessage, []string, string, error) {
	return nil, nil, "", fmt.Errorf("%s is not a trigger", e.meta.Type)
}

type erasedTrigger[T, U any] struct {
	factory func(Context) TriggerNode[T, U]
	meta    Meta
}

func (e *erasedTrigger[T, U]) Meta() Meta      { return e.meta }
func (e *erasedTrigger[T, U]) Inputs() []Field { return fieldsOf[T]() }
func (e *erasedTrigger[T, U]) Outputs(json.RawMessage) ([]Field, error) {
	return fieldsOf[U](), nil
}
func (e *erasedTrigger[T, U]) Run(Context, []json.RawMessage) ([]json.RawMessage, error) {
	return nil, fmt.Errorf("triggers do not run")
}

func (e *erasedTrigger[T, U]) Poll(ctx Context, cfg json.RawMessage, cursor string) ([]json.RawMessage, []string, string, error) {
	var config T
	if err := json.Unmarshal(cfg, &config); err != nil {
		return nil, nil, "", &NodeError{Code: "INVALID_CONFIG", Message: err.Error()}
	}
	events, next, err := e.factory(ctx).Poll(config, cursor)
	if err != nil {
		return nil, nil, "", err
	}
	data := make([]U, len(events))
	keys := make([]string, len(events))
	for i, ev := range events {
		data[i], keys[i] = ev.Data, ev.Key
	}
	raw, err := marshalAll(data)
	return raw, keys, next, err
}

func outputsOf[T, U any](n Node[T, U], cfg json.RawMessage) ([]Field, error) {
	dyn, ok := any(n).(DynamicOutputs[T])
	if !ok {
		return fieldsOf[U](), nil
	}
	var config T
	if len(cfg) > 0 {
		if err := json.Unmarshal(cfg, &config); err != nil {
			return nil, err
		}
	}
	return dyn.OutputsFor(config), nil
}

func marshalAll[U any](out []U) ([]json.RawMessage, error) {
	res := make([]json.RawMessage, len(out))
	for i, u := range out {
		b, err := json.Marshal(u)
		if err != nil {
			return nil, err
		}
		res[i] = b
	}
	return res, nil
}

var fileType = reflect.TypeOf(File{})

// fieldsOf derives declarations from `json` and `area` struct tags:
//
//	Repo string `json:"repo" area:"required,templatable,label=github.repo"`
func fieldsOf[T any]() []Field {
	t := reflect.TypeOf((*T)(nil)).Elem()
	if t.Kind() != reflect.Struct {
		return nil // map[string]any: dynamic, declared by OutputsFor
	}
	var fields []Field
	for i := 0; i < t.NumField(); i++ {
		sf := t.Field(i)
		key := strings.Split(sf.Tag.Get("json"), ",")[0]
		if key == "" || key == "-" {
			continue
		}
		f := Field{Key: key, Type: typeName(sf.Type), LabelKey: key}
		for _, opt := range strings.Split(sf.Tag.Get("area"), ",") {
			switch {
			case opt == "required":
				f.Required = true
			case opt == "templatable":
				f.Templatable = true
			case opt == "secret":
				f.Secret = true
			case strings.HasPrefix(opt, "label="):
				f.LabelKey = strings.TrimPrefix(opt, "label=")
			}
		}
		fields = append(fields, f)
	}
	return fields
}

func typeName(t reflect.Type) string {
	switch {
	case t == fileType:
		return "file"
	case t.Kind() == reflect.String:
		return "string"
	case t.Kind() == reflect.Bool:
		return "boolean"
	case t.Kind() >= reflect.Int && t.Kind() <= reflect.Float64:
		return "number"
	case t.Kind() == reflect.Slice:
		return typeName(t.Elem()) + "[]"
	}
	return "object"
}

// CatalogEntry is one node as exposed to clients.
type CatalogEntry struct {
	Meta
	Inputs         []Field `json:"inputs"`
	Outputs        []Field `json:"outputs,omitempty"`
	DynamicOutputs bool    `json:"dynamicOutputs,omitempty"`
}

type Catalog struct {
	SchemaVersion int            `json:"schemaVersion"`
	CatalogHash   string         `json:"catalogHash"`
	Nodes         []CatalogEntry `json:"nodes"`
}

// ToCatalog builds the catalogue from the registered code: no second list.
func (r *Registry) ToCatalog() Catalog {
	types := make([]string, 0, len(r.nodes))
	for t := range r.nodes {
		types = append(types, t)
	}
	sort.Strings(types)
	c := Catalog{SchemaVersion: 1}
	for _, t := range types {
		e := r.nodes[t]
		out, _ := e.Outputs(nil)
		entry := CatalogEntry{Meta: e.Meta(), Inputs: e.Inputs(), Outputs: out}
		if out == nil {
			entry.DynamicOutputs = true
		}
		c.Nodes = append(c.Nodes, entry)
	}
	b, _ := json.Marshal(c.Nodes)
	sum := sha256.Sum256(b)
	c.CatalogHash = hex.EncodeToString(sum[:8])
	return c
}
