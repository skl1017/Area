import type { Session, SessionStatus } from '@area/shared/session'
import { useSyncExternalStore } from 'react'

// Re-renders when the session changes: loading, logged in or logged out.
export function useSessionStatus(session: Session): SessionStatus {
  return useSyncExternalStore(session.subscribe, session.getStatus)
}
