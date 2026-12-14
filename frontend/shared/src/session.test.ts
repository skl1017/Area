import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSession, REFRESH_TOKEN_KEY, type Refresh, type RefreshOutcome } from './session'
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
