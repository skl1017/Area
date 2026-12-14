// Client-side session: the access token lives in memory only, the refresh
// token in localStorage so that a reload or a new tab stays logged in.
// The contract returns tokens in JSON (no HttpOnly cookie), so a script
// running on the page could read the refresh token: the CSP and the absence
// of any HTML injection are what protect it.
// The refresh logic itself is shared with the mobile client (@area/shared/session).
import { createSession } from '@area/shared/session'
import { rawAuthClient } from '../api/raw'

const REFRESH_KEY = 'area.refreshToken'

const session = createSession(
  {
    get: () => localStorage.getItem(REFRESH_KEY),
    set: (token) => localStorage.setItem(REFRESH_KEY, token),
    remove: () => localStorage.removeItem(REFRESH_KEY),
  },
  (refreshToken) => rawAuthClient.POST('/api/v1/auth/refresh', { body: { refreshToken } }),
)

export const { getRefreshToken, isLoggedIn, saveTokens, clearSession, getAccessToken } = session

// For useSyncExternalStore. Logging in or out in another tab changes
// localStorage, which fires `storage` here.
export function subscribe(listener: () => void): () => void {
  const unlisten = session.listen(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === REFRESH_KEY || event.key === null) {
      session.forgetAccessToken()
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    unlisten()
    window.removeEventListener('storage', onStorage)
  }
}

// Tests only.
export function resetSessionForTests(): void {
  session.reset()
}
