// Client-side session: the access token lives in memory only, the refresh
// token in localStorage so that a reload or a new tab stays logged in.
// The contract returns tokens in JSON (no HttpOnly cookie), so a script
// running on the page could read the refresh token: the CSP and the absence
// of any HTML injection are what protect it.
import type { components } from '../api/generated/auth'
import { rawAuthClient } from '../api/raw'

type TokenPair = components['schemas']['TokenPair']

const REFRESH_KEY = 'area.refreshToken'
// Refresh a little before expiry, so a request never leaves with a token that
// expires on the way.
const EXPIRY_MARGIN_MS = 30_000

let access: { token: string; expiresAt: number } | null = null
let refreshing: Promise<string | null> | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

export function getRefreshToken(): string | null {
  return localStorage.getItem(REFRESH_KEY)
}

export function isLoggedIn(): boolean {
  return getRefreshToken() !== null
}

export function saveTokens(pair: TokenPair): void {
  access = { token: pair.accessToken, expiresAt: Date.now() + pair.expiresIn * 1000 }
  localStorage.setItem(REFRESH_KEY, pair.refreshToken)
  notify()
}

export function clearSession(): void {
  access = null
  localStorage.removeItem(REFRESH_KEY)
  notify()
}

// A valid access token, refreshed when needed, or null when logged out.
// Concurrent callers share a single refresh: the server rotates the refresh
// token and would treat a second use as theft.
export function getAccessToken(): Promise<string | null> {
  if (access && access.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
    return Promise.resolve(access.token)
  }
  const refreshToken = getRefreshToken()
  if (!refreshToken) return Promise.resolve(null)
  refreshing ??= refresh(refreshToken).finally(() => {
    refreshing = null
  })
  return refreshing
}

async function refresh(refreshToken: string): Promise<string | null> {
  try {
    const { data, response } = await rawAuthClient.POST('/api/v1/auth/refresh', {
      body: { refreshToken },
    })
    if (data) {
      saveTokens(data)
      return data.accessToken
    }
    // Rejected token: the session is over. Any other failure (5xx) keeps it,
    // the next request will try again.
    if (response.status === 401) clearSession()
    return null
  } catch {
    // Network error: same as a 5xx.
    return null
  }
}

// For useSyncExternalStore. Logging in or out in another tab changes
// localStorage, which fires `storage` here.
export function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  const onStorage = (event: StorageEvent) => {
    if (event.key === REFRESH_KEY || event.key === null) {
      access = null
      listener()
    }
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(listener)
    window.removeEventListener('storage', onStorage)
  }
}

// Tests only.
export function resetSessionForTests(): void {
  access = null
  refreshing = null
}
