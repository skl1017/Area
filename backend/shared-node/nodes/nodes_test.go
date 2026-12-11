package nodes

import (
	"encoding/json"
	"flag"
	"os"
	"slices"
	"testing"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
)

var update = flag.Bool("update", false, "rewrite testdata/catalog.json from the registry")

const snapshot = "testdata/catalog.json"

func catalog(t *testing.T) sharednode.Catalog {
	t.Helper()
	r, err := Registry()
	if err != nil {
		t.Fatal(err)
	}
	c, err := r.ToCatalog()
	if err != nil {
		t.Fatal(err)
	}
	return c
}

// The snapshot shows in review what a change of a node does to the catalog
// that clients receive, hash included.
func TestCatalogSnapshot(t *testing.T) {
	got, err := json.MarshalIndent(catalog(t), "", "  ")
	if err != nil {
		t.Fatal(err)
	}
	got = append(got, '\n')
	if *update {
		if err := os.WriteFile(snapshot, got, 0o600); err != nil {
			t.Fatal(err)
		}
	}
	want, err := os.ReadFile(snapshot)
	if err != nil {
		t.Fatal(err)
	}
	if string(got) != string(want) {
		t.Fatalf("the catalog differs from %s; if the change is intended, run `go test ./nodes -update` and review the diff:\n%s", snapshot, got)
	}
}

func TestEveryCatalogKeyHasALabel(t *testing.T) {
	keys := catalog(t).I18nKeys()
	translations, err := Translations()
	if err != nil {
		t.Fatal(err)
	}
	for _, locale := range Locales {
		labels := translations[locale]
		for _, k := range keys {
			if labels[k] == "" {
				t.Errorf("i18n/%s.json: no label for %q", locale, k)
			}
		}
		for k := range labels {
			if !slices.Contains(keys, k) {
				t.Errorf("i18n/%s.json: %q is not a catalog key", locale, k)
			}
		}
	}
}
