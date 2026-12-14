import { focusManager, QueryCache, QueryClient } from '@tanstack/react-query'
import { AppState } from 'react-native'

// TanStack Query skill: React Native focus via focusManager.setEventListener (no useEffect in the tree).
focusManager.setEventListener((handleFocus) => {
  const subscription = AppState.addEventListener('change', (state) => {
    handleFocus(state === 'active')
  })
  return () => subscription.remove()
})

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (error, query) => {
      console.error('Query failed', query.queryKey, error)
    },
  }),
  defaultOptions: { queries: { staleTime: 30_000 } },
})
