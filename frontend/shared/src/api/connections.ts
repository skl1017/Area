// Calls to connector-service: the user's connections to third-party services.
import { queryOptions } from '@tanstack/react-query'
import type { ApiClients } from './client'
import { send } from './problem'

export const connectionKeys = {
  all: ['connections'] as const,
  list: () => [...connectionKeys.all, 'list'] as const,
}

export function connectionsQueryOptions(api: ApiClients) {
  return queryOptions({
    queryKey: connectionKeys.list(),
    queryFn: ({ signal }) => send(() => api.connector.GET('/api/v1/connections', { signal })),
  })
}

export type AuthorizeConnection = {
  // Service id from the catalog, e.g. `github`.
  service: string
  // Where the provider flow ends: `<web origin>/connections/callback` or
  // `area://connections/callback`. connector-service redirects there with
  // `?status=connected&connectionId=…` or `?status=error&error=…`.
  redirectUri: string
}

// Asks connector-service for the provider URL of a service, which the client
// then opens (same tab on the web, custom tab on mobile). On the web the
// response also sets the cookie that binds the flow to this browser, so the
// call has to come from the browser that navigates.
export async function authorizeConnection(
  api: ApiClients,
  { service, redirectUri }: AuthorizeConnection,
): Promise<string> {
  const output = await send(() =>
    api.connector.POST('/api/v1/connections/{service}/authorize', {
      params: { path: { service } },
      body: { redirectUri },
    }),
  )
  return output.authorizationUrl
}

// Workflows using the connection stop triggering (`paused_auth`).
export async function deleteConnection(api: ApiClients, connectionId: string): Promise<void> {
  await send(() =>
    api.connector.DELETE('/api/v1/connections/{connectionId}', {
      params: { path: { connectionId } },
    }),
  )
}
