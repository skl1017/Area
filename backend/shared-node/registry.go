package sharednode

import (
	"errors"
	"fmt"
	"maps"
	"reflect"
	"regexp"
	"runtime"
	"slices"
	"strings"
)

type AuthType string

const (
	AuthOAuth2 AuthType = "oauth2"
	// AuthNone is for built-in services, whose nodes need no connection.
	AuthNone AuthType = "none"
)

// Service groups nodes in the catalog: every node of a service has a Type
// prefixed by its ID, e.g. "github.create_issue" for "github".
type Service struct {
	ID   string
	Auth AuthType
}

// NameKey is the i18n key of the service name: "services.<id>.name".
func (s Service) NameKey() string { return "services." + s.ID + ".name" }

var (
	serviceID = regexp.MustCompile(`^[a-z][a-z0-9_]*$`)
	nodeType  = regexp.MustCompile(`^[a-z][a-z0-9_]*\.[a-z][a-z0-9_]*$`)
)

// Registry holds every node AREA knows, and generates the catalog from them
// (ToCatalog): there is no second list written by hand.
//
// Registration never fails on the spot, so that adding a node stays a single
// line: errors are collected and returned by Err and ToCatalog.
type Registry struct {
	services map[string]Service
	nodes    map[string]entry
	// labels are the translations by locale, then by i18n key.
	labels map[string]map[string]string
	errs   []error
}

// entry is a registered node with T and U erased: Go cannot keep Node[T, U]
// of different T and U in one map. It holds what the catalog needs.
type entry struct {
	meta    Meta
	inputs  []Input
	outputs []Output
	dynamic bool
	run     runFunc
	poll    triggerPollFunc
	webhook triggerWebhookFunc
}

func NewRegistry() *Registry {
	return &Registry{services: map[string]Service{}, nodes: map[string]entry{}, labels: map[string]map[string]string{}}
}

// AddTranslations gives the labels of one locale, by i18n key. They are not
// part of the catalog, but of its hash: a changed label changes the ETag.
func (r *Registry) AddTranslations(locale string, labels map[string]string) {
	if _, dup := r.labels[locale]; dup {
		r.errs = append(r.errs, fmt.Errorf("translations %q: given twice", locale))
		return
	}
	r.labels[locale] = maps.Clone(labels)
}

// AddService declares a service; its nodes may be registered before or after.
func (r *Registry) AddService(s Service) {
	_, dup := r.services[s.ID]
	switch {
	case !serviceID.MatchString(s.ID):
		r.errs = append(r.errs, fmt.Errorf("service %q: id must match %s", s.ID, serviceID))
	case s.Auth != AuthOAuth2 && s.Auth != AuthNone:
		r.errs = append(r.errs, fmt.Errorf("service %q: unknown auth type %q", s.ID, s.Auth))
	case dup:
		r.errs = append(r.errs, fmt.Errorf("service %q: declared twice", s.ID))
	default:
		r.services[s.ID] = s
	}
}

// Register adds an action / reaction or the condition. The factory is the
// node constructor; it is called once here, with a zero NodeContext, to read
// Meta: it must not use the context before Run.
func Register[T, U any](r *Registry, factory func(NodeContext) Node[T, U]) {
	n, err := construct(factory)
	if err != nil {
		r.errs = append(r.errs, err)
		return
	}
	meta := n.Meta()
	if meta.Kind != KindReaction && meta.Kind != KindCondition {
		r.fail(meta, fmt.Errorf("kind %q: Register takes a reaction or a condition", meta.Kind))
		return
	}
	e, err := newEntry[T, U](meta, n)
	e.run = runnerOf(factory)
	r.add(e, err)
}

// RegisterTrigger adds a trigger, which has Poll instead of Run.
func RegisterTrigger[T, U any](r *Registry, factory func(NodeContext) TriggerNode[T, U]) {
	n, err := construct(factory)
	if err != nil {
		r.errs = append(r.errs, err)
		return
	}
	meta := n.Meta()
	if meta.Kind != KindTrigger {
		r.fail(meta, fmt.Errorf("kind %q: RegisterTrigger takes a trigger", meta.Kind))
		return
	}
	e, err := newEntry[T, U](meta, n)
	if err != nil {
		r.fail(meta, err)
		return
	}
	e.poll = newTriggerPollFunc(factory)
	r.add(e, nil)
}

// RegisterWebhookTrigger adds a trigger fed by webhook only (no Poll).
func RegisterWebhookTrigger[T, U any](r *Registry, factory func(NodeContext) WebhookTrigger[T, U]) {
	n, err := construct(factory)
	if err != nil {
		r.errs = append(r.errs, err)
		return
	}
	meta := n.Meta()
	if meta.Kind != KindTrigger {
		r.fail(meta, fmt.Errorf("kind %q: RegisterWebhookTrigger takes a trigger", meta.Kind))
		return
	}
	e, err := newEntry[T, U](meta, n)
	if err != nil {
		r.fail(meta, err)
		return
	}
	e.webhook = newTriggerWebhookFunc(factory)
	r.add(e, nil)
}

// construct calls the factory and reads Meta, turning a panic (a constructor
// that uses the zero NodeContext) into a registration error.
func construct[N interface{ Meta() Meta }](factory func(NodeContext) N) (n N, err error) {
	defer func() {
		if p := recover(); p != nil {
			name := runtime.FuncForPC(reflect.ValueOf(factory).Pointer()).Name()
			err = fmt.Errorf("constructor %s: panic with a zero NodeContext: %v", name, p)
		}
	}()
	n = factory(NodeContext{})
	n.Meta()
	return n, nil
}

func newEntry[T, U any](meta Meta, node any) (entry, error) {
	e := entry{meta: meta}
	if err := checkMeta(meta); err != nil {
		return e, err
	}
	if meta.Requires != nil {
		// A copy, so the node keeps its own; scopes are a list in the catalog.
		req := *meta.Requires
		req.Scopes = append([]string{}, req.Scopes...)
		e.meta.Requires = &req
	}
	var err error
	if e.inputs, err = InputsOf[T](); err != nil {
		return e, err
	}
	if e.inputs == nil {
		return e, fmt.Errorf("its configuration must be a struct, got %s", typeName[T]())
	}
	hasOptions := func(in Input) bool { return in.HasOptions }
	if _, ok := node.(OptionsProvider); !ok && slices.ContainsFunc(e.inputs, hasOptions) {
		return e, errors.New("an input is tagged options: implement OptionsProvider")
	}
	if e.outputs, err = OutputsOf[U](); err != nil {
		return e, err
	}
	keyInputs := 0
	for _, in := range e.inputs {
		if in.OutputKeys {
			keyInputs++
		}
	}
	e.dynamic = keyInputs > 0
	switch {
	case keyInputs > 1:
		return e, errors.New("only one input can be tagged outputs")
	case e.dynamic && e.outputs != nil:
		return e, fmt.Errorf("an input is tagged outputs: its items must not be a struct, got %s", typeName[U]())
	case e.dynamic:
		// The keys are the values of the outputs input of each instance: the
		// catalog only says so.
		e.outputs = []Output{}
	case e.outputs == nil:
		return e, fmt.Errorf("its items are %s, not a struct: tag an input outputs", typeName[U]())
	}
	isResult := func(o Output) bool { return o.Key == "result" && o.Type == TypeBoolean }
	if meta.Kind == KindCondition && !slices.ContainsFunc(e.outputs, isResult) {
		return e, errors.New("a condition must publish a boolean \"result\", the engine routes on it")
	}
	return e, nil
}

func checkMeta(m Meta) error {
	switch {
	case !nodeType.MatchString(m.Type):
		return fmt.Errorf("type must match %s", nodeType)
	case !strings.HasPrefix(m.Type, m.Service+"."):
		return fmt.Errorf("type must start with its service %q", m.Service+".")
	case m.Version < 1:
		return fmt.Errorf("version must be at least 1, got %d", m.Version)
	case m.Cardinality != CardinalityOne && m.Cardinality != CardinalityMany:
		return fmt.Errorf("unknown cardinality %q", m.Cardinality)
	case m.Requires != nil && m.Requires.Connection == "":
		return errors.New("requires has no connection")
	}
	return nil
}

func (r *Registry) add(e entry, err error) {
	_, dup := r.nodes[e.meta.Type]
	switch {
	case err != nil:
		r.fail(e.meta, err)
	case dup:
		r.fail(e.meta, errors.New("registered twice"))
	default:
		r.nodes[e.meta.Type] = e
	}
}

func (r *Registry) fail(m Meta, err error) {
	r.errs = append(r.errs, fmt.Errorf("node %q: %w", m.Type, err))
}

// Err reports every registration error, and the references between nodes and
// services that do not hold: a node of an undeclared service, a node of an
// OAuth2 service without a connection, a connection to a service without
// auth, a service without nodes.
func (r *Registry) Err() error {
	errs := slices.Clone(r.errs)
	used := map[string]bool{}
	for _, t := range slices.Sorted(maps.Keys(r.nodes)) {
		m := r.nodes[t].meta
		used[m.Service] = true
		service, declared := r.services[m.Service]
		if !declared {
			errs = append(errs, fmt.Errorf("node %q: service %q is not declared", t, m.Service))
		}
		if m.Requires == nil {
			// Its Credentials would be nil at run time.
			if declared && service.Auth == AuthOAuth2 {
				errs = append(errs, fmt.Errorf("node %q: service %q is oauth2, the node must declare requires", t, m.Service))
			}
			continue
		}
		switch s, ok := r.services[m.Requires.Connection]; {
		case !ok:
			errs = append(errs, fmt.Errorf("node %q: connection %q is not a declared service", t, m.Requires.Connection))
		case s.Auth == AuthNone:
			errs = append(errs, fmt.Errorf("node %q: connection %q has no auth", t, s.ID))
		}
	}
	for _, id := range slices.Sorted(maps.Keys(r.services)) {
		if !used[id] {
			errs = append(errs, fmt.Errorf("service %q: no node registered", id))
		}
	}
	return errors.Join(errs...)
}

func typeName[T any]() string { return fmt.Sprintf("%T", *new(T)) }
