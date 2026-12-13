package sharednode

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"maps"
	"slices"
)

// SchemaVersion is the version of the catalog format, not of its content:
// it changes only when clients must read the catalog differently.
const SchemaVersion = "1.0"

// Catalog is the JSON description of every node, served by workflow-service
// (Catalog in workflow.openapi.yaml). Clients build their forms from it.
type Catalog struct {
	SchemaVersion string `json:"schemaVersion"`
	// CatalogHash is "sha256:<hex>" of the catalog and of its translations
	// (Registry.AddTranslations): the ETag of the catalog and of its labels.
	CatalogHash string           `json:"catalogHash"`
	Services    []CatalogService `json:"services"`
}

type CatalogService struct {
	ID      string        `json:"id"`
	NameKey string        `json:"nameKey"`
	Auth    CatalogAuth   `json:"auth"`
	Nodes   []CatalogNode `json:"nodes"`
}

type CatalogAuth struct {
	Type AuthType `json:"type"`
	// Scopes is the union of the scopes its nodes require.
	Scopes []string `json:"scopes"`
}

type CatalogNode struct {
	Meta
	Inputs []Input `json:"inputs"`
	// Outputs is empty when DynamicOutputs is set: the keys are the values of
	// the input with OutputKeys in the configuration of each instance.
	Outputs        []Output `json:"outputs"`
	DynamicOutputs bool     `json:"dynamicOutputs,omitempty"`
}

// MarshalJSON keeps the fields of the node: the one promoted from Meta would
// serialize Meta alone.
func (n CatalogNode) MarshalJSON() ([]byte, error) {
	return json.Marshal(struct {
		metaJSON
		Inputs         []Input  `json:"inputs"`
		Outputs        []Output `json:"outputs"`
		DynamicOutputs bool     `json:"dynamicOutputs,omitempty"`
	}{n.toJSON(), n.Inputs, n.Outputs, n.DynamicOutputs})
}

// ToCatalog generates the catalog from the registered nodes. Services are
// sorted by id and nodes by type, so the same code always gives the same
// hash; inputs and outputs keep their declaration order, the order of the
// form.
func (r *Registry) ToCatalog() (Catalog, error) {
	if err := r.Err(); err != nil {
		return Catalog{}, err
	}
	nodes := map[string][]CatalogNode{}
	scopes := map[string]map[string]bool{}
	for _, t := range slices.Sorted(maps.Keys(r.nodes)) {
		e := r.nodes[t]
		nodes[e.meta.Service] = append(nodes[e.meta.Service], CatalogNode{
			Meta:           e.meta,
			Inputs:         e.inputs,
			Outputs:        e.outputs,
			DynamicOutputs: e.dynamic,
		})
		if req := e.meta.Requires; req != nil {
			if scopes[req.Connection] == nil {
				scopes[req.Connection] = map[string]bool{}
			}
			for _, s := range req.Scopes {
				scopes[req.Connection][s] = true
			}
		}
	}

	c := Catalog{SchemaVersion: SchemaVersion, Services: []CatalogService{}}
	for _, id := range slices.Sorted(maps.Keys(r.services)) {
		s := r.services[id]
		c.Services = append(c.Services, CatalogService{
			ID:      id,
			NameKey: s.NameKey(),
			Auth:    CatalogAuth{Type: s.Auth, Scopes: append([]string{}, slices.Sorted(maps.Keys(scopes[id]))...)},
			Nodes:   nodes[id],
		})
	}
	// Everything but the hash itself, and the labels: an ETag that changes when
	// the format, a node or a translation does. Maps marshal in key order.
	b, err := json.Marshal(struct {
		SchemaVersion string                       `json:"schemaVersion"`
		Services      []CatalogService             `json:"services"`
		Translations  map[string]map[string]string `json:"translations"`
	}{c.SchemaVersion, c.Services, r.labels})
	if err != nil {
		return Catalog{}, err
	}
	sum := sha256.Sum256(b)
	c.CatalogHash = "sha256:" + hex.EncodeToString(sum[:])
	return c, nil
}

// I18nKeys lists, sorted and once each, every i18n key the catalog refers to:
// the labels every locale must provide.
func (c Catalog) I18nKeys() []string {
	keys := map[string]bool{}
	for _, s := range c.Services {
		keys[s.NameKey] = true
		for _, n := range s.Nodes {
			keys[n.NameKey()] = true
			keys[n.DescriptionKey()] = true
			for _, in := range n.Inputs {
				keys[in.LabelKey] = true
				for _, o := range in.Options {
					keys[o.LabelKey] = true
				}
			}
			for _, out := range n.Outputs {
				keys[out.LabelKey] = true
			}
		}
	}
	delete(keys, "")
	return slices.Sorted(maps.Keys(keys))
}
