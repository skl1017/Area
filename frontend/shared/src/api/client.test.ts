import { describe, expect, it, vi } from 'vitest'
import { createSession, REFRESH_TOKEN_KEY } from '../session'
import { tokenPair } from '../test/fixtures'
import { fakeGateway, json, memoryStorage, problem } from '../test/http'
import { createRefresh, login } from './auth'
import { createApiClients } from './client'

const baseUrl = 'http://gateway.test'

function setup(routes: Parameters<typeof fakeGateway>[0], initial: Record<string, string> = {}) {
  const gateway = fakeGateway(routes)
  const { storage, values } = memoryStorage(initial)
  const session = createSession(storage, createRefresh({ baseUrl, fetch: gateway.fetch }))
  const api = createApiClients({ baseUrl, session, fetch: gateway.fetch })
  return { ...gateway, api, session, values }
}

describe('createApiClients', () => {
  it('sends the access token to the services', async () => {
    const { api, session, requests } = setup({
      'GET /api/v1/workflows': () => json({ items: [], nextCursor: null }),
    })
    await session.saveTokens(tokenPair())

    await api.workflow.GET('/api/v1/workflows')

    expect(requests[0]?.headers.get('Authorization')).toBe('Bearer access-1')
  })

  it('refreshes an expired access token through the auth service', async () => {
    const { api, requests } = setup(
      {
        'POST /api/v1/auth/refresh': () => json(tokenPair(2)),
        'GET /api/v1/connections': () => json({ items: [] }),
      },
      { [REFRESH_TOKEN_KEY]: 'refresh-1' },
    )

    await api.connector.GET('/api/v1/connections')

    expect(requests.map((r) => r.path)).toEqual(['/api/v1/auth/refresh', '/api/v1/connections'])
    expect(requests[0]?.body).toEqual({ refreshToken: 'refresh-1' })
    expect(requests[1]?.headers.get('Authorization')).toBe('Bearer access-2')
  })

  it('ends the session when a service rejects the access token', async () => {
    const { api, session } = setup({
      'GET /api/v1/auth/me': () => problem(401, 'UNAUTHORIZED'),
    })
    await session.saveTokens(tokenPair())

    await api.account.GET('/api/v1/auth/me')

    expect(session.isLoggedIn()).toBe(false)
  })

  it('keeps the session on a 401 of the public auth routes (wrong password)', async () => {
    const { api, session, requests } = setup({
      'POST /api/v1/auth/login': () => problem(401, 'INVALID_CREDENTIALS'),
    })
    await session.saveTokens(tokenPair())

    await expect(login(api, { email: 'a@b.c', password: 'nope' })).rejects.toThrow(
      'INVALID_CREDENTIALS',
    )

    expect(requests[0]?.headers.has('Authorization')).toBe(false)
    expect(session.isLoggedIn()).toBe(true)
  })
})

describe('createRefresh', () => {
  it('reports a rejected refresh token, and keeps the session on a 5xx or a network error', async () => {
    const answers = [problem(401, 'INVALID_REFRESH_TOKEN'), new Response(null, { status: 503 })]
    const fetch = vi.fn(async () => {
      const next = answers.shift()
      if (!next) throw new TypeError('Failed to fetch')
      return next
    })
    const refresh = createRefresh({ baseUrl, fetch })

    expect(await refresh('a')).toEqual({ status: 'rejected' })
    expect(await refresh('b')).toMatchObject({ status: 'unavailable' })
    expect(await refresh('c')).toMatchObject({
      status: 'unavailable',
      error: expect.any(TypeError),
    })
  })
})
