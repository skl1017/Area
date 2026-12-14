import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  createSession,
  REFRESH_TOKEN_KEY,
  type Refresh,
  type RefreshOutcome,
  type SessionLock,
} from './session'
import { tokenPair } from './test/fixtures'
import { memoryStorage } from './test/http'

afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
})

function refreshWith(...outcomes: RefreshOutcome[]) {
  return vi.fn<Refresh>(async () => {
    const next = outcomes.shift()
    if (!next) throw new Error('unexpected refresh')
    return next
  })
}

// A refresh that answers when the test says so.
function pendingRefresh() {
  let answer: ((outcome: RefreshOutcome) => void) | undefined
  const refresh = vi.fn<Refresh>(() => new Promise<RefreshOutcome>((resolve) => (answer = resolve)))
  return {
    refresh,
    started: () => vi.waitFor(() => expect(answer).toBeDefined()),
    answer: (outcome: RefreshOutcome) => answer?.(outcome),
  }
}

// What navigator.locks gives the web: one holder at a time, in call order.
function mutex(): SessionLock {
  let tail: Promise<unknown> = Promise.resolve()
  return (_name, task) => {
    const run = tail.then(task, task)
    tail = run.catch(() => undefined)
    return run
  }
}

describe.each([false, true])('session (asynchronous storage: %s)', (async) => {
  it('starts logged out without a refresh token, logged in with one', async () => {
    const out = createSession(memoryStorage({}, { async }).storage, refreshWith())
    const inside = createSession(
      memoryStorage({ [REFRESH_TOKEN_KEY]: 'refresh-1' }, { async }).storage,
      refreshWith(),
    )
    await Promise.all([out.ready, inside.ready])

    expect(out.getStatus()).toBe('loggedOut')
    expect(inside.getStatus()).toBe('loggedIn')
    expect(inside.getRefreshToken()).toBe('refresh-1')
  })

  it('keeps the access token in memory and the refresh token in the storage', async () => {
    const { storage, values } = memoryStorage({}, { async })
    const session = createSession(storage, refreshWith())
    const listener = vi.fn()
    session.subscribe(listener)

    await session.saveTokens(tokenPair())

    expect(await session.getAccessToken()).toBe('access-1')
    expect(values.get(REFRESH_TOKEN_KEY)).toBe('refresh-1')
    expect(session.isLoggedIn()).toBe(true)
    expect(listener).toHaveBeenCalled()
  })

  it('refreshes 30 s before expiry, once for concurrent callers', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    const { storage, values } = memoryStorage({}, { async })
    const refresh = refreshWith({ status: 'refreshed', tokens: tokenPair(2) })
    const session = createSession(storage, refresh)
    await session.saveTokens(tokenPair(1))

    vi.advanceTimersByTime(900_000 - 31_000)
    expect(await session.getAccessToken()).toBe('access-1')
    vi.advanceTimersByTime(2_000)
    const tokens = await Promise.all([session.getAccessToken(), session.getAccessToken()])

    expect(tokens).toEqual(['access-2', 'access-2'])
    expect(refresh).toHaveBeenCalledTimes(1)
    expect(refresh).toHaveBeenCalledWith('refresh-1')
    expect(values.get(REFRESH_TOKEN_KEY)).toBe('refresh-2')
  })

  it('reads the refresh token from the storage, which another tab may have rotated', async () => {
    const { storage, values } = memoryStorage({ [REFRESH_TOKEN_KEY]: 'refresh-1' }, { async })
    const refresh = refreshWith({ status: 'refreshed', tokens: tokenPair(3) })
    const session = createSession(storage, refresh)
    await session.ready

    values.set(REFRESH_TOKEN_KEY, 'refresh-2')
    await session.getAccessToken()

    expect(refresh).toHaveBeenCalledWith('refresh-2')
  })

  it('ends the session when the refresh token is rejected', async () => {
    const { storage, values } = memoryStorage({ [REFRESH_TOKEN_KEY]: 'stolen' }, { async })
    const session = createSession(storage, refreshWith({ status: 'rejected' }))

    expect(await session.getAccessToken()).toBeNull()
    expect(session.isLoggedIn()).toBe(false)
    expect(values.has(REFRESH_TOKEN_KEY)).toBe(false)
  })

  it('keeps the session when the server cannot refresh', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const { storage, values } = memoryStorage({ [REFRESH_TOKEN_KEY]: 'refresh-1' }, { async })
    const session = createSession(
      storage,
      refreshWith({ status: 'unavailable', error: new TypeError('Failed to fetch') }),
    )

    expect(await session.getAccessToken()).toBeNull()
    expect(session.isLoggedIn()).toBe(true)
    expect(values.get(REFRESH_TOKEN_KEY)).toBe('refresh-1')
  })

  it('does not bring back a session logged out during a refresh', async () => {
    const { storage } = memoryStorage({ [REFRESH_TOKEN_KEY]: 'refresh-1' }, { async })
    let answer: ((outcome: RefreshOutcome) => void) | undefined
    const session = createSession(
      storage,
      () => new Promise<RefreshOutcome>((resolve) => (answer = resolve)),
    )
    await session.ready

    const pending = session.getAccessToken()
    await vi.waitFor(() => expect(answer).toBeDefined())
    await session.clear()
    answer?.({ status: 'refreshed', tokens: tokenPair(2) })

    expect(await pending).toBeNull()
    expect(session.isLoggedIn()).toBe(false)
  })

  it('does not bring back a session another tab logged out of during a refresh', async () => {
    const { storage, values } = memoryStorage({ [REFRESH_TOKEN_KEY]: 'refresh-1' }, { async })
    const server = pendingRefresh()
    const session = createSession(storage, server.refresh)
    await session.ready

    const pending = session.getAccessToken()
    await server.started()
    // The storage event of that logout has not arrived yet.
    values.delete(REFRESH_TOKEN_KEY)
    server.answer({ status: 'refreshed', tokens: tokenPair(2) })

    expect(await pending).toBeNull()
    expect(session.isLoggedIn()).toBe(false)
    expect(values.has(REFRESH_TOKEN_KEY)).toBe(false)
  })

  it('does not bring back a session logged out in another tab once reloaded', async () => {
    const { storage, values } = memoryStorage({ [REFRESH_TOKEN_KEY]: 'refresh-1' }, { async })
    const server = pendingRefresh()
    const session = createSession(storage, server.refresh)
    await session.ready

    const pending = session.getAccessToken()
    await server.started()
    values.delete(REFRESH_TOKEN_KEY)
    await session.reload()
    server.answer({ status: 'refreshed', tokens: tokenPair(2) })

    expect(await pending).toBeNull()
    expect(session.isLoggedIn()).toBe(false)
    expect(values.has(REFRESH_TOKEN_KEY)).toBe(false)
  })

  it('keeps the session another tab logged into when a late refresh is rejected', async () => {
    const { storage, values } = memoryStorage({ [REFRESH_TOKEN_KEY]: 'refresh-1' }, { async })
    const server = pendingRefresh()
    const session = createSession(storage, server.refresh)
    await session.ready

    const pending = session.getAccessToken()
    await server.started()
    values.set(REFRESH_TOKEN_KEY, 'other-1')
    await session.reload()
    server.answer({ status: 'rejected' })

    expect(await pending).toBeNull()
    expect(session.isLoggedIn()).toBe(true)
    expect(values.get(REFRESH_TOKEN_KEY)).toBe('other-1')
  })

  it('never sends the same refresh token from two tabs', async () => {
    const { storage, values } = memoryStorage({ [REFRESH_TOKEN_KEY]: 'refresh-1' }, { async })
    // The server rotates the token and rejects a reused one.
    let current = 1
    const refresh = vi.fn<Refresh>(async (token) => {
      await Promise.resolve()
      if (token !== `refresh-${current}`) return { status: 'rejected' }
      current += 1
      return { status: 'refreshed', tokens: tokenPair(current) }
    })
    const lock = mutex()
    const tabs = [
      createSession(storage, refresh, { lock }),
      createSession(storage, refresh, { lock }),
    ]
    await Promise.all(tabs.map((tab) => tab.ready))

    const tokens = await Promise.all(tabs.map((tab) => tab.getAccessToken()))

    expect(tokens).toEqual(['access-2', 'access-3'])
    expect(refresh.mock.calls).toEqual([['refresh-1'], ['refresh-2']])
    expect(values.get(REFRESH_TOKEN_KEY)).toBe('refresh-3')
  })

  it('reload with `ended` shows the logout even if the storage holds the next session', async () => {
    const { storage, values } = memoryStorage({ [REFRESH_TOKEN_KEY]: 'refresh-1' }, { async })
    const session = createSession(storage, refreshWith())
    await session.ready
    const seen: string[] = []
    session.subscribe(() => seen.push(session.getStatus()))

    values.set(REFRESH_TOKEN_KEY, 'other-1')
    await session.reload({ ended: true })

    expect(seen).toEqual(['loggedOut', 'loggedIn'])
    expect(session.getRefreshToken()).toBe('other-1')
  })

  it('reload forgets the access token and reads the storage again', async () => {
    const { storage, values } = memoryStorage({}, { async })
    const session = createSession(storage, refreshWith({ status: 'rejected' }))
    await session.saveTokens(tokenPair())

    values.delete(REFRESH_TOKEN_KEY)
    await session.reload()

    expect(session.isLoggedIn()).toBe(false)
    expect(await session.getAccessToken()).toBeNull()
  })
})

describe('session with an asynchronous storage', () => {
  it('is loading until the storage answers', async () => {
    const session = createSession(memoryStorage({}, { async: true }).storage, refreshWith())

    expect(session.getStatus()).toBe('loading')
    await session.ready
    expect(session.getStatus()).toBe('loggedOut')
  })

  it('lets a login made while loading win over the first read', async () => {
    const { storage } = memoryStorage({}, { async: true })
    const session = createSession(storage, refreshWith())

    await session.saveTokens(tokenPair())
    await session.ready

    expect(session.isLoggedIn()).toBe(true)
  })

  it('is logged out when the storage cannot be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    const session = createSession(
      {
        getItem: () => Promise.reject(new Error('keychain locked')),
        setItem: () => Promise.resolve(),
        removeItem: () => Promise.resolve(),
      },
      refreshWith(),
    )

    await session.ready

    expect(session.getStatus()).toBe('loggedOut')
  })
})
