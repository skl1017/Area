import type { QueryClient } from '@tanstack/react-query'
import { mobileKeys } from './mobile-keys'

// Forgets what came from the server, when the user or the server changes. The
// server address stays: ApiProvider observes that query for the whole life of
// the app, and removing it (queryClient.clear()) would leave the provider on
// the old one, blind to any later change.
export function clearServerData(queryClient: QueryClient): void {
  queryClient.removeQueries({
    predicate: ({ queryKey }) => queryKey[0] !== mobileKeys.serverUrl[0],
  })
  queryClient.getMutationCache().clear()
}
