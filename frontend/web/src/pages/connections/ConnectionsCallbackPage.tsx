import { Navigate, useSearchParams } from 'react-router'

// Errors the connector can send back (contract: connectionCallback).
const CALLBACK_ERRORS = ['access_denied', 'missing_scopes', 'server_error'] as const
type CallbackError = (typeof CALLBACK_ERRORS)[number]

export type CallbackResult = { status: 'connected' } | { status: 'error'; error: CallbackError }

function isCallbackError(value: string | null): value is CallbackError {
  return (CALLBACK_ERRORS as readonly (string | null)[]).includes(value)
}

// Where the provider, through connector-service, sends the user back:
// ?status=connected&connectionId=… or ?status=error&error=…
// The result is handed to the connections page, and the callback URL leaves
// the history so that "back" does not land here again.
export function ConnectionsCallbackPage() {
  const [params] = useSearchParams()
  const error = params.get('error')
  const result: CallbackResult =
    params.get('status') === 'connected'
      ? { status: 'connected' }
      : { status: 'error', error: isCallbackError(error) ? error : 'server_error' }

  return <Navigate to="/connections" replace state={{ result }} />
}
