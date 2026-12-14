// Client-side session, shared by every client. The access token lives in
// memory only; the refresh token goes to a storage given by the platform
// (localStorage on the web, expo-secure-store on Android), so that a reload or
// a new start stays logged in.
import type { components } from './api/generated/auth'

export type TokenPair = components['schemas']['TokenPair']

type MaybePromise<T> = T | Promise<T>

// localStorage answers at once, expo-secure-store with a promise: both fit.
export interface SessionStorage {
  getItem(key: string): MaybePromise<string | null>
  setItem(key: string, value: string): MaybePromise<void>
  removeItem(key: string): MaybePromise<void>
}

// What became of a refresh attempt. `rejected` (401) ends the session;
// `unavailable` (network error, 5xx) keeps it, the next request tries again.
export type RefreshOutcome =
  | { status: 'refreshed'; tokens: TokenPair }
  | { status: 'rejected' }
  | { status: 'unavailable'; error: unknown }

export type Refresh = (refreshToken: string) => Promise<RefreshOutcome>

// Runs `task` while holding the lock `name`. Every tab of the web client
// shares the refresh token, so the web gives a lock shared by them (Web
// Locks); a single process (Android) needs none, and that is the default.
export type SessionLock = <T>(name: string, task: () => Promise<T>) => Promise<T>

export type SessionOptions = {
  lock?: SessionLock
}

// `loading` until an asynchronous storage has been read once.
export type SessionStatus = 'loading' | 'loggedIn' | 'loggedOut'

export interface Session {
  // Resolves once the storage has been read.
  readonly ready: Promise<void>
  // Stable between changes: usable as a useSyncExternalStore snapshot.
  getStatus(): SessionStatus
  isLoggedIn(): boolean
  // The refresh token last read or written, without reading the storage.
  getRefreshToken(): string | null
  // A valid access token, refreshed when needed, or null when logged out or
  // when the server cannot refresh it right now.
  getAccessToken(): Promise<string | null>
  saveTokens(pair: TokenPair): Promise<void>
  clear(): Promise<void>
  // Forgets the access token and reads the storage again: another tab or
  // process may have changed it. `ended`: that change was a logout, even if
  // the storage already holds the next session; listeners see it end.
  reload(options?: { ended?: boolean }): Promise<void>
  subscribe(listener: () => void): () => void
}

export const REFRESH_TOKEN_KEY = 'area.refreshToken'
// Refresh a little before expiry, so a request never leaves with a token that
// expires on the way.
export const EXPIRY_MARGIN_MS = 30_000
export const REFRESH_LOCK = 'area.refresh'

const noLock: SessionLock = (_name, task) => task()

function isPromise<T>(value: MaybePromise<T>): value is Promise<T> {
  return typeof value === 'object' && value !== null && 'then' in value
}

export function createSession(
  storage: SessionStorage,
  refresh: Refresh,
  { lock = noLock }: SessionOptions = {},
): Session {
  let access: { token: string; expiresAt: number } | null = null
  let refreshToken: string | null = null
  let status: SessionStatus = 'loading'
  // Concurrent callers share a single refresh: the server rotates the refresh
  // token and treats a second use as theft.
  let refreshing: Promise<string | null> | null = null
  // Bumped by every login and logout, here or seen in the storage: a refresh
  // started before one of them must not bring back the session it replaced.
  let generation = 0
  // Writes run one after the other, so an asynchronous storage ends up with
  // the last value. A synchronous storage is written before the call returns.
  let writing: Promise<void> | null = null
  const listeners = new Set<() => void>()

  function notify(): void {
    for (const listener of listeners) listener()
  }

  function setRefreshToken(token: string | null): void {
    const next: SessionStatus = token === null ? 'loggedOut' : 'loggedIn'
    const changed = next !== status || token !== refreshToken
    refreshToken = token
    status = next
    if (changed) notify()
  }

  function write(operation: () => MaybePromise<void>): Promise<void> {
    if (writing === null) {
      const result = operation()
      if (!isPromise(result)) return Promise.resolve()
      writing = result
    } else {
      writing = writing.then(operation, operation)
    }
    const current = writing
    const settle = () => {
      if (writing === current) writing = null
    }
    current.then(settle, settle)
    return current
  }

  // A login or logout that happens while an asynchronous read is in flight
  // wins over what the read returns.
  function read(): MaybePromise<string | null> {
    const started = generation
    const apply = (token: string | null): string | null => {
      if (started !== generation) return refreshToken
      if (token !== refreshToken) generation += 1
      setRefreshToken(token)
      return refreshToken
    }
    const result = storage.getItem(REFRESH_TOKEN_KEY)
    return isPromise(result) ? result.then(apply) : apply(result)
  }

  // The storage stays the reference: another tab may have rotated the token.
  async function readAfterWrites(): Promise<string | null> {
    if (writing) await writing
    return read()
  }

  function saveTokens(pair: TokenPair): Promise<void> {
    generation += 1
    access = { token: pair.accessToken, expiresAt: Date.now() + pair.expiresIn * 1000 }
    setRefreshToken(pair.refreshToken)
    return write(() => storage.setItem(REFRESH_TOKEN_KEY, pair.refreshToken))
  }

  function clear(): Promise<void> {
    generation += 1
    access = null
    setRefreshToken(null)
    return write(() => storage.removeItem(REFRESH_TOKEN_KEY))
  }

  function validAccessToken(): string | null {
    return access && access.expiresAt - EXPIRY_MARGIN_MS > Date.now() ? access.token : null
  }

  // Runs inside the lock, so the storage read here already holds the token
  // another tab may have rotated while this one waited.
  async function renew(): Promise<string | null> {
    const token = await readAfterWrites()
    if (token === null) return null
    const started = generation
    const outcome = await refresh(token)
    // Reading the storage again catches a logout or a login of another tab
    // whose storage event has not arrived yet: the answer then belongs to a
    // session that is gone, and must neither be saved nor clear the new one.
    await readAfterWrites()
    if (started !== generation) return validAccessToken()
    switch (outcome.status) {
      case 'refreshed':
        await saveTokens(outcome.tokens)
        return outcome.tokens.accessToken
      case 'rejected':
        await clear()
        return null
      case 'unavailable':
        console.warn('Session refresh unavailable, the session is kept', outcome.error)
        return null
    }
  }

  function getAccessToken(): Promise<string | null> {
    const valid = validAccessToken()
    if (valid !== null) return Promise.resolve(valid)
    refreshing ??= lock(REFRESH_LOCK, renew).finally(() => {
      refreshing = null
    })
    return refreshing
  }

  async function reload({ ended = false }: { ended?: boolean } = {}): Promise<void> {
    access = null
    if (ended) {
      generation += 1
      setRefreshToken(null)
    }
    await read()
  }

  // A storage that cannot be read holds no session: the user logs in again.
  const initial = read()
  const ready = isPromise(initial)
    ? initial.then(
        () => undefined,
        (error: unknown) => {
          console.error('Session storage could not be read, logged out', error)
          if (status === 'loading') setRefreshToken(null)
        },
      )
    : Promise.resolve()

  return {
    ready,
    getStatus: () => status,
    isLoggedIn: () => status === 'loggedIn',
    getRefreshToken: () => refreshToken,
    getAccessToken,
    saveTokens,
    clear,
    reload,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}
