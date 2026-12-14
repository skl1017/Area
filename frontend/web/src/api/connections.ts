// Calls to connector-service, as TanStack Query hooks. Pages never call the
// client directly.
import { useMutation } from '@tanstack/react-query'
import { connectorClient } from './client'
import { type ApiError, send } from '@area/shared/api/problem'

// Where the provider flow ends: the connector redirects here with
// `?status=connected&connectionId=…` or `?status=error&error=…`.
// It must be in CONNECTOR_ALLOWED_CLIENT_REDIRECTS on the server.
export const CONNECTION_CALLBACK_PATH = '/connections/callback'

export function connectionRedirectUri(): string {
  return `${window.location.origin}${CONNECTION_CALLBACK_PATH}`
}

// Asks connector-service for the provider URL of a service. The browser must
// then navigate to it: the response also sets the cookie that binds the flow
// to this browser (CSRF protection), so the call has to come from here.
export function useAuthorizeConnection() {
  return useMutation<string, ApiError, string>({
    mutationFn: async (service) => {
      const output = await send(() =>
        connectorClient.POST('/api/v1/connections/{service}/authorize', {
          params: { path: { service } },
          body: { redirectUri: connectionRedirectUri() },
        }),
      )
      return output.authorizationUrl
    },
  })
}
