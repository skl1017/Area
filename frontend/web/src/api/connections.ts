// connector-service, bound to the web clients.
import {
  authorizeConnection as authorizeConnectionWith,
  connectionKeys,
  connectionsQueryOptions,
  deleteConnection as deleteConnectionWith,
} from '@area/shared/api/connections'
import { api } from '@/api/client'

export { connectionKeys }

// Where the provider flow ends: the connector redirects here with
// `?status=connected&connectionId=…` or `?status=error&error=…`.
// It must be in CONNECTOR_ALLOWED_CLIENT_REDIRECTS on the server.
export const CONNECTION_CALLBACK_PATH = '/connections/callback'

export function connectionRedirectUri(): string {
  return `${window.location.origin}${CONNECTION_CALLBACK_PATH}`
}

export function connectionsQuery() {
  return connectionsQueryOptions(api)
}

// The provider URL of a service. The browser must then navigate to it: the
// response also sets the cookie that binds the flow to this browser (CSRF
// protection), so the call has to come from here.
export function authorizeConnection(service: string): Promise<string> {
  return authorizeConnectionWith(api, { service, redirectUri: connectionRedirectUri() })
}

// Workflows using the connection stop triggering (`paused_auth`).
export function deleteConnection(connectionId: string): Promise<void> {
  return deleteConnectionWith(api, connectionId)
}
