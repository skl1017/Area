import type { Session } from '@area/shared/session'
import { SplashScreen } from 'expo-router'

// Hides the native splash once session.ready has settled and the status is no longer loading.
// Imperative hook-up for ApiProvider: not a TanStack query (no server fetch).
export function bindSessionSplash(session: Session): () => void {
  let hidden = false
  const tryHide = () => {
    if (hidden || session.getStatus() === 'loading') return
    hidden = true
    void SplashScreen.hideAsync()
  }
  void session.ready.then(tryHide)
  return session.subscribe(tryHide)
}
