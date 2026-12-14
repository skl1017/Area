import { describe, expect, it } from 'vitest'
import { createSession } from '../session'
import { tokenPair } from '../test/fixtures'
import { fakeGateway, json, memoryStorage } from '../test/http'
import {
  base64Url,
  createPkce,
  createRefresh,
  exchangeOidcCode,
  logout,
  oidcStartUrl,
  type PkceCrypto,
  pkceChallenge,
} from './auth'
import { createApiClients } from './client'

const baseUrl = 'http://gateway.test'

// Web Crypto, as the web client passes it.
const webCrypto: PkceCrypto = {
  getRandomValues: (bytes) => crypto.getRandomValues(bytes),
  sha256: (data) => crypto.subtle.digest('SHA-256', data),
}

function setup(routes: Parameters<typeof fakeGateway>[0]) {
  const gateway = fakeGateway(routes)
  const { storage, values } = memoryStorage()
  const session = createSession(storage, createRefresh({ baseUrl, fetch: gateway.fetch }))
  return { ...gateway, values, api: createApiClients({ baseUrl, session, fetch: gateway.fetch }) }
}

describe('PKCE', () => {
  it('encodes base64url without padding', () => {
    expect(base64Url(new Uint8Array([]))).toBe('')
    expect(base64Url(new Uint8Array([0xfb]))).toBe('-w')
    expect(base64Url(new Uint8Array([0xfb, 0xff]))).toBe('-_8')
    expect(base64Url(new Uint8Array([0x66, 0x6f, 0x6f]))).toBe('Zm9v')
  })

  it('derives the S256 challenge of RFC 7636 appendix B', async () => {
    const challenge = await pkceChallenge(webCrypto, 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk')

    expect(challenge).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM')
  })

  it('creates a verifier and a state the contract accepts', async () => {
    const pkce = await createPkce(webCrypto)

    expect(pkce.verifier).toMatch(/^[A-Za-z0-9._~-]{43,128}$/)
    expect(pkce.challenge).toMatch(/^[A-Za-z0-9_-]{43}$/)
    expect(pkce.state.length).toBeGreaterThanOrEqual(16)
    expect(await pkceChallenge(webCrypto, pkce.verifier)).toBe(pkce.challenge)
  })
})

describe('OIDC login', () => {
  it('builds the start URL the browser navigates to', () => {
    const { api } = setup({})

    const url = new URL(
      oidcStartUrl(api, {
        provider: 'google',
        redirectUri: 'http://localhost:8081/auth/callback',
        state: 's'.repeat(22),
        codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      }),
    )

    expect(url.origin + url.pathname).toBe('http://gateway.test/api/v1/auth/oidc/google/start')
    expect(Object.fromEntries(url.searchParams)).toEqual({
      redirectUri: 'http://localhost:8081/auth/callback',
      state: 's'.repeat(22),
      codeChallenge: 'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
      codeChallengeMethod: 'S256',
    })
  })

  it('exchanges the code and stores the session', async () => {
    const { api, requests, values } = setup({
      'POST /api/v1/auth/oidc/token': () => json(tokenPair()),
    })
    const body = { code: 'c', codeVerifier: 'v'.repeat(43), redirectUri: 'area://auth/callback' }

    await exchangeOidcCode(api, body)

    expect(requests[0]?.body).toEqual(body)
    expect(api.session.isLoggedIn()).toBe(true)
    expect(values.get('area.refreshToken')).toBe('refresh-1')
  })
})

describe('logout', () => {
  it('ends the local session, then revokes the refresh token', async () => {
    const { api, requests } = setup({
      'POST /api/v1/auth/logout': () => new Response(null, { status: 204 }),
    })
    await api.session.saveTokens(tokenPair())

    await logout(api)

    expect(api.session.isLoggedIn()).toBe(false)
    expect(requests[0]?.body).toEqual({ refreshToken: 'refresh-1' })
  })
})
