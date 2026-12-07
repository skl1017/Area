// OAuth2 connections to third-party services (connector-service): which
// services can be connected, starting the provider flow, reading its result,
// and removing a connection. Pages only render what these hooks return.
import { useQueryClient } from '@tanstack/react-query'
import { redirectTo } from '../lib/navigation'
import type { CatalogService } from './catalog'
import { connectorApi } from './client'
import type { components } from './generated/connector'

export type Connection = components['schemas']['Connection']

export const CONNECTIONS_CALLBACK_PATH = '/connections/callback'

// Only OAuth2 services are connected by the user; unknown auth types are
// ignored, as the contract requires.
export function oauthServices(services: CatalogService[]): CatalogService[] {
  return services.filter((service) => service.auth.type === 'oauth2')
}

export function useConnections() {
  return connectorApi.useQuery('get', '/api/v1/connections')
}

// Asks the connector for the provider's authorization URL and leaves the app
// for it. The provider sends the user back to CONNECTIONS_CALLBACK_PATH.
export function useConnectService() {
  const authorize = connectorApi.useMutation('post', '/api/v1/connections/{service}/authorize', {
    onSuccess: (data) => redirectTo(data.authorizationUrl),
  })
  return {
    ...authorize,
    connect: (service: string) =>
      authorize.mutate({
        params: { path: { service } },
        body: { redirectUri: `${window.location.origin}${CONNECTIONS_CALLBACK_PATH}` },
      }),
  }
}

export function useDisconnect() {
  const queryClient = useQueryClient()
  const remove = connectorApi.useMutation('delete', '/api/v1/connections/{connectionId}', {
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['get', '/api/v1/connections'] }),
  })
  return {
    ...remove,
    disconnect: (connectionId: string) => remove.mutate({ params: { path: { connectionId } } }),
  }
}

// Errors the connector can send back (contract: connectionCallback).
const CALLBACK_ERRORS = ['access_denied', 'missing_scopes', 'server_error'] as const
type CallbackError = (typeof CALLBACK_ERRORS)[number]

export type CallbackResult = { status: 'connected' } | { status: 'error'; error: CallbackError }

function isCallbackError(value: string | null): value is CallbackError {
  return CALLBACK_ERRORS.some((error) => error === value)
}

// Result of the provider flow, from the callback URL:
// ?status=connected&connectionId=… or ?status=error&error=…
export function callbackResult(params: URLSearchParams): CallbackResult {
  const error = params.get('error')
  return params.get('status') === 'connected'
    ? { status: 'connected' }
    : { status: 'error', error: isCallbackError(error) ? error : 'server_error' }
}
