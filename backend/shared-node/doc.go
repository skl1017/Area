// Package sharednode is area-nodes: the single implementation of every AREA
// node. Only the Worker executes this code; the other services consume the
// catalog generated from it.
//
// A node is a Go type that implements one of:
//
//   - Node[T, U]: an Action / REAction or the condition. Run receives the
//     input items once templates are resolved and returns the published items;
//     DryRun does the same without effect, for runs in test mode.
//   - TriggerNode[T, U]: detects events by polling.
//   - WebhookTrigger[T, U]: detects events from incoming webhooks only.
//
// Optional interface, detected by type assertion: OptionsProvider (values
// fetched from the provider for a builder selector). Published keys that
// depend on the instance configuration are declared by an input tagged
// `outputs`, whose values are the keys: workflow-service reads them to
// validate references at save, without running node code.
//
// Inputs and outputs are declared once, on the T and U structs, with a `json`
// tag for the key and an `area` tag for the rest:
//
//	Repo  string `json:"repo" area:"required,options,label=github.issue.repo"`
//	Title string `json:"title" area:"required,templatable,label=github.issue.title"`
//	URL   string `json:"url" area:"type=url,label=github.issue.url"`
//
// InputsOf and OutputsOf read these tags and reject any unknown option, so a
// typo fails a test instead of passing in silence. Errors are reported as a
// *NodeError, never inside U. Non-text data travels between nodes as a File.
//
// The {{ nodeId.key }} references of templatable inputs are resolved by the
// template package before Run.
//
// Every node is added to a Registry with Register, RegisterTrigger or
// RegisterWebhookTrigger, under a
// Service declared with AddService; ToCatalog generates from it the catalog
// that clients and workflow-service read. The registry of the project is
// nodes.Registry: a new node is one line there, plus its i18n labels.
package sharednode
