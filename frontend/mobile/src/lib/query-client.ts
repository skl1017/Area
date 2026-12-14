import { focusManager, QueryCache, QueryClient } from '@tanstack/react-query'
import { AppState } from 'react-native'

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      console.error('Query failed', query.queryKey, error)
    },
  }),
  defaultOptions: { queries: { staleTime: 30_000 } },
})

// React Native has no window focus event: coming back to the foreground is what
// refetches stale queries. Returns the unsubscribe function.
export function watchAppFocus(): () => void {
  const subscription = AppState.addEventListener('change', (status) => {
    focusManager.setFocused(status === 'active')
  })
  return () => subscription.remove()
}
