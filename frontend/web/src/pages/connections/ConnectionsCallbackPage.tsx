import { Navigate, useSearchParams } from 'react-router'
import { callbackResult } from '../../api/connections'

// Where the provider, through connector-service, sends the user back. The
// result is handed to the connections page, and the callback URL leaves the
// history so that "back" does not land here again.
export function ConnectionsCallbackPage() {
  const [params] = useSearchParams()
  return <Navigate to="/connections" replace state={{ result: callbackResult(params) }} />
}
