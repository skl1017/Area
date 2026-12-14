import type { QueryClient } from '@tanstack/react-query'
import { act, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { api } from '@/api/client'
import { connectionsQuery } from '@/api/connections'
import i18n from '@/i18n'
import {
  clearSession,
  getAccessToken,
  isLoggedIn,
  resetSessionForTests,
  saveTokens,
} from '@/lib/session'
import { json, mockApi, problem, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'

// The workflow client stands for every client that carries the Bearer token.
const client = () => api.workflow.GET('/api/v1/workflows')

beforeEach(() => {
  resetSessionForTests()
  vi.useRealTimers()
})

describe('session', () => {
  it('sends the access token to the services', async () => {
    saveTokens(tokenPair())
    const requests = mockApi({
      'GET /api/v1/workflows': () => json({ items: [], nextCursor: null }),
    })

    await client()

    expect(requests[0]?.headers.get('Authorization')).toBe('Bearer access-1')
  })

  it('refreshes an expired access token once for concurrent requests', async () => {
    vi.useFakeTimers({ toFake: ['Date'] })
    saveTokens(tokenPair(1))
    vi.advanceTimersByTime(15 * 60_000)
    const requests = mockApi({
      'POST /api/v1/auth/refresh': () => json(tokenPair(2)),
    })

    const tokens = await Promise.all([getAccessToken(), getAccessToken()])

    expect(tokens).toEqual(['access-2', 'access-2'])
    expect(requests.filter((r) => r.path === '/api/v1/auth/refresh')).toHaveLength(1)
    expect(requests[0]?.body).toEqual({ refreshToken: 'refresh-1' })
    expect(localStorage.getItem('area.refreshToken')).toBe('refresh-2')
  })

  it('ends the session when the refresh token is rejected', async () => {
    localStorage.setItem('area.refreshToken', 'stolen')
    mockApi({ 'POST /api/v1/auth/refresh': () => problem(401, 'INVALID_REFRESH_TOKEN') })

    expect(await getAccessToken()).toBeNull()
    expect(isLoggedIn()).toBe(false)
  })

  it('keeps the session when the server is down', async () => {
    localStorage.setItem('area.refreshToken', 'refresh-1')
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    )

    expect(await getAccessToken()).toBeNull()
    expect(isLoggedIn()).toBe(true)
  })

  it('ends the session when a service rejects the access token', async () => {
    saveTokens(tokenPair())
    mockApi({ 'GET /api/v1/workflows': () => problem(401, 'UNAUTHORIZED') })

    await client().catch(() => {})

    expect(isLoggedIn()).toBe(false)
  })
})

describe('authenticated routes', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en')
  })

  const CATALOG = {
    'GET /api/v1/catalog': () => json({ schemaVersion: '1.0', catalogHash: 'h', services: [] }),
  }

  it('sends logged-out users to the login page with the way back', async () => {
    mockApi(CATALOG)
    const { router } = await renderApp('/connections?tab=2')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Log in')
    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toEqual({ next: '/connections?tab=2' })
  })

  it('lets logged-in users through', async () => {
    saveTokens(tokenPair())
    mockApi(CATALOG)
    await renderApp('/connections')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Connections')
  })

  it('leaves a protected page as soon as the session ends', async () => {
    saveTokens(tokenPair())
    mockApi(CATALOG)
    const { router } = await renderApp('/connections')

    act(() => clearSession())

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  const CONNECTIONS = {
    ...CATALOG,
    'GET /api/v1/connections': () => json({ items: [] }),
  }

  // Keys of the queries removed from the cache: a page that stays reloads
  // its data at once, so the cache alone does not show it was emptied.
  function watchRemovals(queryClient: QueryClient) {
    const removed: unknown[] = []
    queryClient.getQueryCache().subscribe((event) => {
      if (event.type === 'removed') removed.push(event.query.queryKey)
    })
    return removed
  }

  it('forgets the cached data of the account when its token is rejected', async () => {
    saveTokens(tokenPair())
    mockApi(CONNECTIONS)
    const { queryClient } = await renderApp('/connections')
    expect(queryClient.getQueryData(connectionsQuery().queryKey)).toBeDefined()
    const removed = watchRemovals(queryClient)

    mockApi({ ...CONNECTIONS, 'GET /api/v1/workflows': () => problem(401, 'UNAUTHORIZED') })
    await act(() => client().catch(() => {}))

    expect(isLoggedIn()).toBe(false)
    expect(removed).toContainEqual(connectionsQuery().queryKey)
  })

  it('forgets the cached data when another tab switched accounts', async () => {
    saveTokens(tokenPair())
    mockApi(CONNECTIONS)
    const { queryClient } = await renderApp('/connections')
    const removed = watchRemovals(queryClient)

    // The other tab logged out, then in as someone else, before this tab
    // handled the first storage event.
    localStorage.setItem('area.refreshToken', 'other-1')
    act(() => {
      window.dispatchEvent(
        new StorageEvent('storage', {
          key: 'area.refreshToken',
          oldValue: 'refresh-1',
          newValue: null,
        }),
      )
    })

    expect(removed).toContainEqual(connectionsQuery().queryKey)
    expect(isLoggedIn()).toBe(true)
  })
})
