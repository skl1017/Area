// Session: the access token lives in memory only, the refresh token in the
// platform's secure storage (Android Keystore) so that the app stays logged in
// after a restart. Same rules as the web client (frontend/web/src/auth/session.ts).
import * as SecureStore from 'expo-secure-store'
import { useSyncExternalStore } from 'react'
import { rawAuthClient } from '../api/raw'
import type { components } from '../api/generated/auth'
import { getServerUrl } from './server'

type TokenPair = components['schemas']['TokenPair']

const REFRESH_KEY = 'area.refreshToken'
// Refresh a little before expiry, so a request never leaves with a token that
// expires on the way.
const EXPIRY_MARGIN_MS = 30_000

let access: { token: string; expiresAt: number } | null = null
let refreshToken: string | null = null
let refreshing: Promise<string | null> | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

export async function loadSession(): Promise<void> {
  refreshToken = await SecureStore.getItemAsync(REFRESH_KEY)
  notify()
}

export function isLoggedIn(): boolean {
  return refreshToken !== null
}

export async function saveTokens(pair: TokenPair): Promise<void> {
  access = { token: pair.accessToken, expiresAt: Date.now() + pair.expiresIn * 1000 }
  refreshToken = pair.refreshToken
  await SecureStore.setItemAsync(REFRESH_KEY, pair.refreshToken)
  notify()
}

export async function clearSession(): Promise<void> {
  access = null
  refreshToken = null
  await SecureStore.deleteItemAsync(REFRESH_KEY)
  notify()
}

// A valid access token, refreshed when needed, or null when logged out.
// Concurrent callers share a single refresh: the server rotates the refresh
// token and would treat a second use as theft.
export function getAccessToken(): Promise<string | null> {
  if (access && access.expiresAt - EXPIRY_MARGIN_MS > Date.now()) {
    return Promise.resolve(access.token)
  }
  const token = refreshToken
  const baseUrl = getServerUrl()
  if (!token || !baseUrl) return Promise.resolve(null)
  refreshing ??= refresh(baseUrl, token).finally(() => {
    refreshing = null
  })
  return refreshing
}

async function refresh(baseUrl: string, token: string): Promise<string | null> {
  try {
    const { data, response } = await rawAuthClient(baseUrl).POST('/api/v1/auth/refresh', {
      body: { refreshToken: token },
    })
    if (data) {
      await saveTokens(data)
      return data.accessToken
    }
    // Rejected token: the session is over. Any other failure (5xx) keeps it,
    // the next request will try again.
    if (response.status === 401) await clearSession()
    return null
  } catch {
    // Network error: same as a 5xx.
    return null
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useIsLoggedIn(): boolean {
  return useSyncExternalStore(subscribe, isLoggedIn)
}

// Tests only.
export function resetSessionForTests(): void {
  access = null
  refreshToken = null
  refreshing = null
}
