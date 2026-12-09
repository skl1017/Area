import { useSyncExternalStore } from 'react'
import { isLoggedIn, subscribe } from './session'

export function useIsLoggedIn(): boolean {
  return useSyncExternalStore(subscribe, isLoggedIn)
}
