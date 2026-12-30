package sharednode

import (
	"fmt"
	"reflect"
	"regexp"
	"strings"
	"time"
)

type FieldType string

// Clients display an unknown type as a plain text field.
const (
	TypeString   FieldType = "string"
	TypeNumber   FieldType = "number"
	TypeBoolean  FieldType = "boolean"
	TypeDatetime FieldType = "datetime"
	TypeURL      FieldType = "url"
	TypeEmail    FieldType = "email"
	TypeObject   FieldType = "object"
	TypeArray    FieldType = "array"
	TypeFile     FieldType = "file"
)

type Input struct {
	Key  string    `json:"key"`
	Type FieldType `json:"type"`
	// Required inputs fail with MISSING_VALUE when they resolve to nothing.
	Required bool `json:"required"`
	// Templatable inputs accept {{ nodeId.key }} references.
	Templatable bool `json:"templatable"`
	// Secret inputs are masked in logs and run history.
	Secret   bool   `json:"secret"`
	LabelKey string `json:"labelKey"`
	// HasOptions: values can be fetched from the provider (OptionsProvider).
	HasOptions bool `json:"hasOptions"`
	// Options is a fixed list of allowed values, e.g. condition operators.
	Options []Option `json:"options,omitempty"`
	// OutputKeys: the values of this input, a list of strings, are the keys
	// the instance publishes (a node with DynamicOutputs in the catalog).
	OutputKeys bool `json:"outputKeys,omitempty"`
	// Pattern is a RE2 regular expression a literal string value must match
	// (save-time and clients). Templates are not checked against it.
	Pattern string `json:"pattern,omitempty"`
	// Resource tells clients which picker to render (e.g. "webhook").
	Resource string `json:"resource,omitempty"`
}

// Output is a published key: the only thing later nodes can reference.
type Output struct {
	Key      string    `json:"key"`
	Type     FieldType `json:"type"`
	LabelKey string    `json:"labelKey"`
}

type Option struct {
	Value    string `json:"value"`
	LabelKey string `json:"labelKey"`
}

type field struct {
	Input
	inputOnly []string // options found that an output cannot carry
}

var (
	fileType = reflect.TypeFor[File]()
	timeType = reflect.TypeFor[time.Time]()
)

// InputsOf derives the inputs declared by the tags of T. It returns nil when
// T is not a struct.
func InputsOf[T any]() ([]Input, error) {
	fields, err := fieldsOf(reflect.TypeFor[T]())
	if err != nil || fields == nil {
		return nil, err
	}
	inputs := make([]Input, len(fields))
	for i, f := range fields {
		inputs[i] = f.Input
	}
	return inputs, nil
}

// OutputsOf derives the outputs declared by the tags of U. It returns nil
// when U is not a struct: such a node declares its outputs with
// DynamicOutputs.
func OutputsOf[U any]() ([]Output, error) {
	t := reflect.TypeFor[U]()
	fields, err := fieldsOf(t)
	if err != nil || fields == nil {
		return nil, err
	}
	outputs := make([]Output, len(fields))
	for i, f := range fields {
		if len(f.inputOnly) > 0 {
			return nil, fmt.Errorf("%s.%s: %q is only valid on an input", t, f.Key, f.inputOnly[0])
		}
		outputs[i] = Output{Key: f.Key, Type: f.Type, LabelKey: f.LabelKey}
	}
	return outputs, nil
}

func fieldsOf(t reflect.Type) ([]field, error) {
	if t.Kind() != reflect.Struct {
		return nil, nil
	}
	fields := []field{}
	seen := map[string]bool{}
	for i := range t.NumField() {
		sf := t.Field(i)
		if !sf.IsExported() {
			continue
		}
		key, _, _ := strings.Cut(sf.Tag.Get("json"), ",")
		if key == "-" {
			continue
		}
		if sf.Anonymous {
			return nil, fmt.Errorf("%s.%s: embedded fields are not supported", t, sf.Name)
		}
		if key == "" {
			return nil, fmt.Errorf("%s.%s: missing json key", t, sf.Name)
		}
		if seen[key] {
			return nil, fmt.Errorf("%s.%s: duplicate json key %q", t, sf.Name, key)
		}
		seen[key] = true
		f, err := parseField(key, sf)
		if err != nil {
			return nil, fmt.Errorf("%s.%s: %w", t, sf.Name, err)
		}
		fields = append(fields, f)
	}
	return fields, nil
}

func parseField(key string, sf reflect.StructField) (field, error) {
	f := field{Input: Input{Key: key, Type: typeOf(sf.Type)}}
	tag, ok := sf.Tag.Lookup("area")
	if !ok {
		return f, fmt.Errorf("missing area tag")
	}
	for _, opt := range strings.Split(tag, ",") {
		name, value, hasValue := strings.Cut(strings.TrimSpace(opt), "=")
		if isFlag(name) && hasValue {
			return f, fmt.Errorf("option %q takes no value", name)
		}
		switch name {
		case "required":
			f.Required = true
		case "templatable":
			f.Templatable = true
		case "secret":
			f.Secret = true
		case "options":
			f.HasOptions = true
		case "outputs":
			f.OutputKeys = true
		case "label":
			f.LabelKey = value
		case "type":
			if err := f.overrideType(sf.Type, value); err != nil {
				return f, err
			}
		case "enum":
			for v := range strings.SplitSeq(value, "|") {
				if v == "" {
					return f, fmt.Errorf("empty enum value")
				}
				f.Options = append(f.Options, Option{Value: v})
			}
		case "pattern":
			if value == "" {
				return f, fmt.Errorf("empty pattern")
			}
			if _, err := regexp.Compile(value); err != nil {
				return f, fmt.Errorf("invalid pattern: %w", err)
			}
			f.Pattern = value
		case "resource":
			if value == "" {
				return f, fmt.Errorf("empty resource")
			}
			f.Resource = value
		default:
			return f, fmt.Errorf("unknown area option %q", opt)
		}
		if name != "label" && name != "type" {
			f.inputOnly = append(f.inputOnly, name)
		}
	}
	if f.LabelKey == "" {
		return f, fmt.Errorf("missing label")
	}
	if err := f.checkOutputKeys(sf.Type); err != nil {
		return f, err
	}
	for i := range f.Options {
		f.Options[i].LabelKey = f.LabelKey + "." + f.Options[i].Value
	}
	return f, nil
}

func isFlag(name string) bool {
	switch name {
	case "required", "templatable", "secret", "options", "outputs":
		return true
	}
	return false
}

// checkOutputKeys: the keys must be known when the workflow is saved, so the
// input is a list of strings and never a template.
func (f *field) checkOutputKeys(t reflect.Type) error {
	if !f.OutputKeys {
		return nil
	}
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	if (t.Kind() != reflect.Slice && t.Kind() != reflect.Array) || t.Elem().Kind() != reflect.String {
		return fmt.Errorf("outputs needs a list of strings, got %s", t)
	}
	if f.Templatable {
		return fmt.Errorf("outputs cannot be templatable: the keys must be known at save")
	}
	return nil
}

// overrideType refines a text field: Go has no url, email or datetime string.
func (f *field) overrideType(t reflect.Type, value string) error {
	for t.Kind() == reflect.Pointer {
		t = t.Elem()
	}
	if t.Kind() != reflect.String && t.Kind() != reflect.Interface {
		return fmt.Errorf("type=%s needs a string field", value)
	}
	switch FieldType(value) {
	case TypeString, TypeURL, TypeEmail, TypeDatetime:
		f.Type = FieldType(value)
		return nil
	}
	return fmt.Errorf("unknown type %q", value)
}

func typeOf(t reflect.Type) FieldType {
	switch t {
	case fileType:
		return TypeFile
	case timeType:
		return TypeDatetime
	}
	switch t.Kind() {
	case reflect.String:
		return TypeString
	case reflect.Bool:
		return TypeBoolean
	case reflect.Int, reflect.Int8, reflect.Int16, reflect.Int32, reflect.Int64,
		reflect.Uint, reflect.Uint8, reflect.Uint16, reflect.Uint32, reflect.Uint64,
		reflect.Float32, reflect.Float64:
		return TypeNumber
	case reflect.Slice, reflect.Array:
		return TypeArray
	case reflect.Pointer:
		return typeOf(t.Elem())
	}
	return TypeObject
}
