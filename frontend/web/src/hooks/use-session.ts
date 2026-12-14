import { useSyncExternalStore } from 'react'
import { session } from '@/lib/session'

// Re-renders when the user logs in or out, in this tab or another one.
export function useIsLoggedIn(): boolean {
  return useSyncExternalStore(session.subscribe, session.isLoggedIn)
}
