import { createHash, webcrypto } from 'node:crypto'
import { createRefresh, type PkceCrypto } from '@area/shared/api/auth'
import { createApiClients } from '@area/shared/api/client'
import { isApiError } from '@area/shared/api/problem'
import { createSession, type SessionStorage } from '@area/shared/session'
import { describe, expect, it, vi } from 'vitest'
import { completeOidcLogin, OIDC_REDIRECT_URI, prepareOidcLogin } from './oidc'

const baseUrl = 'http://gateway.test'

const nodeCrypto: PkceCrypto = {
  getRandomValues: (bytes) => webcrypto.getRandomValues(bytes),
  sha256: (data) => webcrypto.subtle.digest('SHA-256', data),
}

const tokens = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  tokenType: 'Bearer',
  expiresIn: 900,
}

function memoryStorage() {
  const values = new Map<string, string>()
  const storage: SessionStorage = {
    getItem: async (key) => values.get(key) ?? null,
    setItem: async (key, value) => {
      values.set(key, value)
    },
    removeItem: async (key) => {
      values.delete(key)
    },
  }
  return { storage, values }
}

// `exchanges` holds the bodies received by POST /oidc/token.
function setup(respond: () => Response = () => Response.json(tokens)) {
  const exchanges: unknown[] = []
  const fetch = async (request: Request): Promise<Response> => {
    if (new URL(request.url).pathname !== '/api/v1/auth/oidc/token') {
      return new Response(null, { status: 404 })
    }
    exchanges.push(await request.json())
    return respond()
  }
  const { storage, values } = memoryStorage()
  const clients = (origin: string) =>
    createApiClients({
      baseUrl: origin,
      session: createSession(storage, createRefresh({ baseUrl: origin, fetch })),
      fetch,
    })
  return { api: clients(baseUrl), clients, storage, values, exchanges }
}

async function start(context: ReturnType<typeof setup>) {
  const url = new URL(await prepareOidcLogin(context.api, context.storage, nodeCrypto))
  return { url, state: url.searchParams.get('state') ?? '' }
}

describe('prepareOidcLogin', () => {
  it('points to the server with the deep link and an S256 challenge', async () => {
    const { url, state } = await start(setup())

    expect(url.origin + url.pathname).toBe(`${baseUrl}/api/v1/auth/oidc/google/start`)
    expect(url.searchParams.get('redirectUri')).toBe('area://auth/callback')
    expect(url.searchParams.get('codeChallengeMethod')).toBe('S256')
    expect(url.searchParams.get('codeChallenge')).toMatch(/^[\w-]{43}$/)
    expect(state.length).toBeGreaterThanOrEqual(16)
  })
})

describe('completeOidcLogin', () => {
  it('exchanges the code with the verifier of the challenge and opens the session', async () => {
    const context = setup()
    const { url, state } = await start(context)

    const outcome = await completeOidcLogin(context.api, context.storage, { code: 'c-1', state })

    expect(outcome).toEqual({ status: 'loggedIn' })
    expect(context.api.session.getStatus()).toBe('loggedIn')
    expect(context.exchanges).toEqual([
      { code: 'c-1', codeVerifier: expect.any(String), redirectUri: OIDC_REDIRECT_URI },
    ])
    const [{ codeVerifier }] = context.exchanges as [{ codeVerifier: string }]
    expect(createHash('sha256').update(codeVerifier).digest('base64url')).toBe(
      url.searchParams.get('codeChallenge'),
    )
  })

  it('accepts a state once', async () => {
    const context = setup()
    const { state } = await start(context)
    await completeOidcLogin(context.api, context.storage, { code: 'c-1', state })

    const again = await completeOidcLogin(context.api, context.storage, { code: 'c-1', state })

    expect(again).toEqual({ status: 'refused', reason: 'invalid_state' })
    expect(context.exchanges).toHaveLength(1)
  })

  it.each([
    ['another state', { code: 'c-1', state: 'forged' }],
    ['no state', { code: 'c-1' }],
  ])('refuses %s without calling the server', async (_name, params) => {
    const context = setup()
    await start(context)

    const outcome = await completeOidcLogin(context.api, context.storage, params)

    expect(outcome).toEqual({ status: 'refused', reason: 'invalid_state' })
    expect(context.exchanges).toHaveLength(0)
  })

  it('refuses a login that this app did not start', async () => {
    const { api, storage } = setup()

    expect(await completeOidcLogin(api, storage, { code: 'c-1', state: 'any' })).toEqual({
      status: 'refused',
      reason: 'invalid_state',
    })
  })

  it('refuses a login started on another server', async () => {
    const context = setup()
    const { state } = await start(context)
    const other = context.clients('http://other.test')

    const outcome = await completeOidcLogin(other, context.storage, { code: 'c-1', state })

    expect(outcome).toEqual({ status: 'refused', reason: 'invalid_state' })
    expect(context.exchanges).toHaveLength(0)
  })

  it.each([
    ['access_denied', 'access_denied'],
    ['account_link_required', 'account_link_required'],
    ['something_new', 'server_error'],
  ])('reports the error %s as %s', async (error, reason) => {
    const context = setup()
    const { state } = await start(context)

    expect(await completeOidcLogin(context.api, context.storage, { error, state })).toEqual({
      status: 'refused',
      reason,
    })
  })

  it('refuses when the stored login is unreadable', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const context = setup()
    const { state } = await start(context)
    context.values.set('area.oidc', '{')

    const outcome = await completeOidcLogin(context.api, context.storage, { code: 'c-1', state })

    expect(outcome).toEqual({ status: 'refused', reason: 'invalid_state' })
    log.mockRestore()
  })

  it('rejects with the API error when the server refuses the code', async () => {
    const context = setup(() =>
      Response.json(
        { type: '/problems/x', title: 'Invalid grant', status: 400, code: 'INVALID_GRANT' },
        { status: 400, headers: { 'Content-Type': 'application/problem+json' } },
      ),
    )
    const { state } = await start(context)

    const failure = await completeOidcLogin(context.api, context.storage, {
      code: 'c-1',
      state,
    }).catch((error: unknown) => error)

    expect(isApiError(failure) && failure.problem?.code).toBe('INVALID_GRANT')
    expect(context.api.session.getStatus()).toBe('loggedOut')
  })
})
