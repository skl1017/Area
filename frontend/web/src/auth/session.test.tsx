import { screen } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { workflowClient } from '../api/client'
import { RequireAuth } from '../components/RequireAuth'
import { json, mockApi, problem, tokenPair } from '../test/api'
import { renderApp } from '../test/render'
import { getAccessToken, isLoggedIn, resetSessionForTests, saveTokens } from './session'

// workflowClient stands for every client that carries the Bearer token.
const client = () => workflowClient.GET('/api/v1/workflows')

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

describe('RequireAuth', () => {
  const routes = [
    { path: '/login', element: <p>login page</p> },
    { element: <RequireAuth />, children: [{ path: '/private', element: <p>private page</p> }] },
  ]

  it('sends logged-out users to the login page with the way back', () => {
    const { router } = renderApp('/private?tab=2', routes)

    expect(screen.getByText('login page')).toBeInTheDocument()
    expect(router.state.location.search).toBe('?next=%2Fprivate%3Ftab%3D2')
  })

  it('lets logged-in users through', () => {
    saveTokens(tokenPair())
    renderApp('/private', routes)

    expect(screen.getByText('private page')).toBeInTheDocument()
  })
})
