// Session logic shared by the web and mobile clients: the access token lives in
// memory only, the refresh token in a store given by the client (localStorage
// on the web, the platform's secure storage on mobile).
import type { components } from './api/generated/auth'

export type TokenPair = components['schemas']['TokenPair']

// Where the refresh token is kept. Synchronous, so that `isLoggedIn()` can be
// read while rendering.
export interface RefreshTokenStore {
  get(): string | null
  set(token: string): void
  remove(): void
}

// Calls `POST /api/v1/auth/refresh` and returns the openapi-fetch result.
export type RefreshCall = (
  refreshToken: string,
) => Promise<{ data?: TokenPair; response: { status: number } }>

// Refresh a little before expiry, so a request never leaves with a token that
// expires on the way.
const EXPIRY_MARGIN_MS = 30_000

export function createSession(store: RefreshTokenStore, callRefresh: RefreshCall) {
  let access: { token: string; expiresAt: number } | null = null
  let refreshing: Promise<string | null> | null = null
  const listeners = new Set<() => void>()

  function notify(): void {
    for (const listener of listeners) listener()
  }

  function saveTokens(pair: TokenPair): void {
    access = { token: pair.accessToken, expiresAt: Date.now() + pair.expiresIn * 1000 }
    store.set(pair.refreshToken)
    notify()
  }

  function clearSession(): void {
    access = null
    store.remove()
    notify()
  }

  async function refresh(refreshToken: string): Promise<string | null> {
    try {
      const { data, response } = await callRefresh(refreshToken)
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

  // A valid access token, refreshed when needed, or null when logged out.
  // Concurrent callers share a single refresh: the server rotates the refresh
  // token and would treat a second use as theft.
  function getAccessToken(): Promise<string | null> {
    if (access && access.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
      return Promise.resolve(access.token)
    }
    const refreshToken = store.get()
    if (!refreshToken) return Promise.resolve(null)
    refreshing ??= refresh(refreshToken).finally(() => {
      refreshing = null
    })
    return refreshing
  }

  return {
    getRefreshToken: (): string | null => store.get(),
    isLoggedIn: (): boolean => store.get() !== null,
    saveTokens,
    clearSession,
    getAccessToken,
    // Called on every login, logout or refresh. Returns the unsubscribe function.
    listen(listener: () => void): () => void {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    // The refresh token changed elsewhere (another tab): drop the access token.
    forgetAccessToken(): void {
      access = null
    },
    // Tests only.
    reset(): void {
      access = null
      refreshing = null
    },
  }
}

export type Session = ReturnType<typeof createSession>
