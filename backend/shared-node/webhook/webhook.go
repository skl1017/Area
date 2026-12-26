// Package webhook implements built-in webhook triggers for AREA.
package webhook

import sharednode "github.com/rayan-ouer/Area/backend/shared-node"

// Service is the built-in webhook integration in the catalog.
var Service = sharednode.Service{ID: "webhook", Auth: sharednode.AuthNone}
