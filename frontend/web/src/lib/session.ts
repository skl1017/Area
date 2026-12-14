// The web side of the shared session (@area/shared/session): the refresh
// token goes to localStorage, so a reload or a new tab stays logged in.
// The contract returns tokens in JSON (no HttpOnly cookie), so a script
// running on the page could read the refresh token: the CSP and the absence
// of any HTML injection are what protect it.
import { createRefresh } from '@area/shared/api/auth'
import { createSession, REFRESH_TOKEN_KEY, type TokenPair } from '@area/shared/session'
import { clientOptions } from '@/api/options'

export const session = createSession(
  {
    getItem: (key) => localStorage.getItem(key),
    setItem: (key, value) => localStorage.setItem(key, value),
    removeItem: (key) => localStorage.removeItem(key),
  },
  createRefresh(clientOptions),
)

// Logging in or out in another tab changes localStorage, which fires
// `storage` here.
window.addEventListener('storage', (event) => {
  if (event.key === REFRESH_TOKEN_KEY || event.key === null) void session.reload()
})

export function isLoggedIn(): boolean {
  return session.isLoggedIn()
}

export function saveTokens(pair: TokenPair): void {
  void session.saveTokens(pair)
}

export function clearSession(): void {
  void session.clear()
}

export function getAccessToken(): Promise<string | null> {
  return session.getAccessToken()
}

// Tests only: forgets the access token and reads localStorage again.
export function resetSessionForTests(): void {
  void session.reload()
}
