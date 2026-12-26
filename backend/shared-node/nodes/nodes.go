// Package nodes is the registry of every AREA node: the Worker executes them
// and announces the catalog generated from it.
//
// Adding a node takes one line in Registry, plus its labels in each
// i18n/<locale>.json; the tests fail until every catalog key has a label.
package nodes

import (
	"embed"
	"encoding/json"
	"fmt"

	sharednode "github.com/rayan-ouer/Area/backend/shared-node"
	"github.com/rayan-ouer/Area/backend/shared-node/core"
	"github.com/rayan-ouer/Area/backend/shared-node/github"
	"github.com/rayan-ouer/Area/backend/shared-node/webhook"
)

// Registry returns every node, or the errors of their declarations.
func Registry() (*sharednode.Registry, error) {
	r := sharednode.NewRegistry()

	r.AddService(core.Service)
	r.AddService(github.Service)
	r.AddService(webhook.Service)
	sharednode.Register(r, core.NewCondition)
	sharednode.RegisterWebhookTrigger(r, webhook.NewReceived)
	sharednode.RegisterTrigger(r, github.NewIssueOpened)
	sharednode.RegisterTrigger(r, github.NewPullRequestOpened)
	sharednode.Register(r, github.NewCommentIssue)
	sharednode.Register(r, github.NewCreateIssue)

	translations, err := Translations()
	if err != nil {
		return nil, err
	}
	for _, locale := range Locales {
		r.AddTranslations(locale, translations[locale])
	}
	return r, r.Err()
}

// Locales are the languages of the catalog labels (Locale in
// workflow.openapi.yaml).
var Locales = []string{"en", "fr"}

//go:embed i18n/*.json
var i18n embed.FS

// Translations maps each locale to its labels, by i18n key.
func Translations() (map[string]map[string]string, error) {
	all := make(map[string]map[string]string, len(Locales))
	for _, locale := range Locales {
		b, err := i18n.ReadFile("i18n/" + locale + ".json")
		if err != nil {
			return nil, err
		}
		var labels map[string]string
		if err := json.Unmarshal(b, &labels); err != nil {
			return nil, fmt.Errorf("i18n/%s.json: %w", locale, err)
		}
		all[locale] = labels
	}
	return all, nil
}
