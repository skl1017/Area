package sharednode

import (
	"fmt"
	"reflect"
	"strings"
	"time"
)

// FieldType is the type of an input or output, as shown in the catalog.
type FieldType string

// Field types. Clients display an unknown type as a plain text field.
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

// Input is a declared parameter, filled in the builder.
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
}

// Output is a published key: the only thing later nodes can reference.
type Output struct {
	Key      string    `json:"key"`
	Type     FieldType `json:"type"`
	LabelKey string    `json:"labelKey"`
}

// Option is one allowed value of an input with a fixed list.
type Option struct {
	Value    string `json:"value"`
	LabelKey string `json:"labelKey"`
}

// field is what one struct field declares, before it becomes an Input or Output.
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
	for i := range f.Options {
		f.Options[i].LabelKey = f.LabelKey + "." + f.Options[i].Value
	}
	return f, nil
}

func isFlag(name string) bool {
	switch name {
	case "required", "templatable", "secret", "options":
		return true
	}
	return false
}

// overrideType refines a text field: Go has no url, email or datetime string.
func (f *field) overrideType(t reflect.Type, value string) error {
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
