package sharednode

import (
	"context"
	"log/slog"
	"net/http"
	"strconv"
)

// NodeContext is what a node receives at construction. The Worker builds one
// node instance per node execution, so Run keeps the pure shape
// Run(items) -> items. Cancellation and the 30 s node timeout come through
// the context.Context passed to each method.
type NodeContext struct {
	RunID  string
	NodeID string
	UserID string
	// ItemIndex is the position of items[0] among all the items the node
	// receives in the run: 0 with CardinalityOne, which gets them all at once,
	// and the item's position with CardinalityMany, which gets one at a time.
	ItemIndex int
	// Credentials gives the access token of the node's connection, through
	// connector-service. Nil when the node needs no connection.
	Credentials Credentials
	// HTTP is the only client a node may use to reach a provider.
	HTTP HTTPClient
	// Log already carries runId and nodeId.
	Log *slog.Logger
}

// IdempotencyKey identifies the side effect of one item, items[i] of the
// current call: "<runId>:<nodeId>:<n>", n counted over the whole run. A node
// sends it to providers that support idempotent requests, so a retry is
// deduplicated while two items of the same run stay distinct.
func (c NodeContext) IdempotencyKey(i int) string {
	return c.RunID + ":" + c.NodeID + ":" + strconv.Itoa(c.ItemIndex+i)
}

// Credentials hands out a valid access token, refreshed if needed.
type Credentials interface {
	AccessToken(ctx context.Context) (string, error)
}

// HTTPClient is satisfied by *http.Client; the Worker injects a client with
// timeouts and SSRF protection, and tests inject a fake.
type HTTPClient interface {
	Do(req *http.Request) (*http.Response, error)
}
