// Package webhooksource lists inbound webhook providers hook-service accepts.
package webhooksource

import "slices"

// Allowed sources for POST /api/v1/webhooks (validated at creation and update).
var Allowed = []string{"github", "linear", "custom"}

func Valid(source string) bool {
	return slices.Contains(Allowed, source)
}
