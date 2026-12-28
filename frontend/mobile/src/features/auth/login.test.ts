import { createRefresh } from '@area/shared/api/auth'
import { createApiClients } from '@area/shared/api/client'
import { createSession, type SessionStorage } from '@area/shared/session'
import { describe, expect, it } from 'vitest'
import { isUnverified, loginErrorKey, signIn, validateLogin } from './login'

const baseUrl = 'http://gateway.test'

const tokens = {
  accessToken: 'access-1',
  refreshToken: 'refresh-1',
  tokenType: 'Bearer',
  expiresIn: 900,
}

function memoryStorage(): SessionStorage {
  const values = new Map<string, string>()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => {
      values.set(key, value)
    },
    removeItem: (key) => {
      values.delete(key)
    },
  }
}

// Answers the login route with `respond`, and anything else with 404.
function setup(respond: (body: unknown) => Response) {
  const fetch = async (request: Request): Promise<Response> => {
    const url = new URL(request.url)
    if (request.method === 'POST' && url.pathname === '/api/v1/auth/login') {
      return respond(await request.json())
    }
    return new Response(null, { status: 404 })
  }
  const session = createSession(memoryStorage(), createRefresh({ baseUrl, fetch }))
  return { session, api: createApiClients({ baseUrl, session, fetch }) }
}

function problemResponse(status: number, code: string): Response {
  return new Response(JSON.stringify({ type: `/problems/${code}`, title: code, status, code }), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })
}

describe('validateLogin', () => {
  it('returns the values when both fields are valid', () => {
    const result = validateLogin({ email: 'ada@example.com', password: 'x' })

    expect(result).toEqual({ ok: true, values: { email: 'ada@example.com', password: 'x' } })
  })

  it('reports one message per invalid field', () => {
    const result = validateLogin({ email: 'not-an-email', password: '' })

    expect(result).toEqual({
      ok: false,
      errors: { email: 'auth.fields.emailInvalid', password: 'auth.fields.passwordRequired' },
    })
  })

  it('reports only the field that is wrong', () => {
    expect(validateLogin({ email: 'ada@example.com', password: '' })).toEqual({
      ok: false,
      errors: { password: 'auth.fields.passwordRequired' },
    })
  })
})

describe('signIn', () => {
  it('stores the session and reports success', async () => {
    const { api, session } = setup(() => Response.json(tokens))

    const outcome = await signIn(api, { email: 'ada@example.com', password: 'secret' })

    expect(outcome).toEqual({ status: 'signedIn' })
    expect(session.getStatus()).toBe('loggedIn')
    expect(session.getRefreshToken()).toBe('refresh-1')
  })

  it('sends nothing when the values are invalid', async () => {
    let calls = 0
    const { api, session } = setup(() => {
      calls += 1
      return Response.json(tokens)
    })

    const outcome = await signIn(api, { email: '', password: 'secret' })

    expect(outcome).toEqual({ status: 'invalid', errors: { email: 'auth.fields.emailInvalid' } })
    expect(calls).toBe(0)
    expect(session.getStatus()).toBe('loggedOut')
  })

  it('rejects with the API error when the credentials are wrong', async () => {
    const { api, session } = setup(() => problemResponse(401, 'INVALID_CREDENTIALS'))

    const failure = await signIn(api, { email: 'ada@example.com', password: 'wrong' }).catch(
      (error: unknown) => error,
    )

    expect(loginErrorKey(failure)).toBe('errors.INVALID_CREDENTIALS')
    expect(session.getStatus()).toBe('loggedOut')
  })
})

describe('loginErrorKey', () => {
  it('maps an error that is not an API error to the generic message', () => {
    expect(loginErrorKey(new Error('boom'))).toBe('errors.UNKNOWN')
  })

  it('maps an unknown code to the generic message', async () => {
    const { api } = setup(() => problemResponse(500, 'SOMETHING_NEW'))

    const failure = await signIn(api, { email: 'ada@example.com', password: 'x' }).catch(
      (error: unknown) => error,
    )

    expect(loginErrorKey(failure)).toBe('errors.UNKNOWN')
  })
})

describe('isUnverified', () => {
  it.each([
    [403, 'EMAIL_NOT_VERIFIED', true],
    [401, 'INVALID_CREDENTIALS', false],
  ])('for a %i %s, answers %s', async (status, code, expected) => {
    const { api } = setup(() => problemResponse(status, code))

    const failure = await signIn(api, { email: 'ada@example.com', password: 'x' }).catch(
      (error: unknown) => error,
    )

    expect(isUnverified(failure)).toBe(expected)
  })
})
