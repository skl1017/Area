package template

import (
	"encoding/json"
	"errors"
	"os"
	"reflect"
	"testing"
)

type suite struct {
	Scope     map[string]any      `json:"scope"`
	Declared  map[string][]string `json:"declared"`
	Ancestors []string            `json:"ancestors"`
	Cases     []struct {
		Name     string `json:"name"`
		Template string `json:"template"`
		Required bool   `json:"required"`
		Expect   any    `json:"expect"`
		Error    string `json:"error"`
	} `json:"cases"`
}

// The same file is replayed by the TypeScript port: one source of truth.
func TestSharedCases(t *testing.T) {
	raw, err := os.ReadFile("../testdata/cases.json")
	if err != nil {
		t.Fatal(err)
	}
	var s suite
	if err := json.Unmarshal(raw, &s); err != nil {
		t.Fatal(err)
	}
	for _, c := range s.Cases {
		t.Run(c.Name, func(t *testing.T) {
			got, err := func() (any, error) {
				if err := Validate(c.Template, s.Ancestors, s.Declared); err != nil {
					return nil, err
				}
				return Resolve(c.Template, s.Scope, c.Required)
			}()
			if c.Error != "" {
				var te *Error
				if !errors.As(err, &te) || te.Code != c.Error {
					t.Fatalf("want %s, got %v (%v)", c.Error, err, got)
				}
				return
			}
			if err != nil || !reflect.DeepEqual(got, c.Expect) {
				t.Fatalf("want %#v, got %#v (%v)", c.Expect, got, err)
			}
		})
	}
}

func FuzzParseNeverPanics(f *testing.F) {
	f.Add("{{ a.b }} {{")
	f.Fuzz(func(t *testing.T, s string) { _, _ = Parse(s) })
}
