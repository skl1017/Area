import { pkceChallenge } from '@area/shared/api/auth'
import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { clearSession, isLoggedIn, resetSessionForTests } from '@/lib/session'
import { json, mockApi, problem, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'

const ORIGIN = 'http://localhost:8081'
const REDIRECT_URI = `${ORIGIN}/auth/callback`
const START = 'GET /api/v1/auth/oidc/google/start'
const TOKEN = 'POST /api/v1/auth/oidc/token'

const redirect = () =>
  new Response(null, { status: 302, headers: { Location: 'https://accounts.google.com/' } })

let assign: ReturnType<typeof vi.fn>

beforeEach(async () => {
  sessionStorage.clear()
  clearSession()
  resetSessionForTests()
  await i18n.changeLanguage('fr')
  assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, origin: ORIGIN, assign })
})

async function clickGoogle() {
  await userEvent.click(await screen.findByRole('button', { name: 'Continuer avec Google' }))
}

// What the login page leaves behind before the browser goes to Google.
function pendingLogin(next = '/connections') {
  sessionStorage.setItem(
    'area.oidc',
    JSON.stringify({
      state: 'state-0123456789abcdef',
      verifier: 'v'.repeat(43),
      redirectUri: REDIRECT_URI,
      next,
    }),
  )
}

const CALLBACK = '/auth/callback?state=state-0123456789abcdef'

describe('Google login button', () => {
  it.each(['/login', '/register'])('is offered on %s', async (path) => {
    mockApi({})
    await renderApp(path)
    expect(await screen.findByRole('button', { name: 'Continuer avec Google' })).toBeInTheDocument()
  })

  it('leaves for the server with a PKCE challenge and a state', async () => {
    mockApi({ [START]: redirect })
    await renderApp('/login?next=%2Fconnections')

    await clickGoogle()

    await waitFor(() => expect(assign).toHaveBeenCalledOnce())
    const url = new URL(assign.mock.calls[0]?.[0])
    const pending = JSON.parse(sessionStorage.getItem('area.oidc') ?? '{}')
    expect(url.pathname).toBe('/api/v1/auth/oidc/google/start')
    expect(url.searchParams.get('redirectUri')).toBe(REDIRECT_URI)
    expect(url.searchParams.get('codeChallengeMethod')).toBe('S256')
    expect(url.searchParams.get('state')).toBe(pending.state)
    expect(url.searchParams.get('codeChallenge')).toBe(
      await pkceChallenge(
        {
          getRandomValues: (bytes) => crypto.getRandomValues(bytes),
          sha256: (data) => crypto.subtle.digest('SHA-256', data),
        },
        pending.verifier,
      ),
    )
    expect(pending).toMatchObject({ redirectUri: REDIRECT_URI, next: '/connections' })
  })

  it.each([
    [404, 'PROVIDER_NOT_CONFIGURED', /n'est pas activée/],
    [503, 'PROVIDER_UNAVAILABLE', /fournisseur est injoignable/],
    [422, 'REDIRECT_URI_NOT_ALLOWED', /adresse de retour/],
  ])('stays on the page and explains a %i %s', async (status, code, message) => {
    mockApi({ [START]: () => problem(status, code) })
    await renderApp('/login')

    await clickGoogle()

    expect(await screen.findByText(message)).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
  })
})

describe('Google login callback', () => {
  it('exchanges the code once, then opens the page asked for', async () => {
    pendingLogin()
    const requests = mockApi({
      [TOKEN]: () => json(tokenPair()),
      'GET /api/v1/catalog': () => json({ schemaVersion: '1.0', catalogHash: 'h', services: [] }),
      'GET /api/v1/connections': () => json({ items: [] }),
    })
    const { router } = await renderApp(`${CALLBACK}&code=area-code`)

    await waitFor(() => expect(router.state.location.pathname).toBe('/connections'))
    expect(isLoggedIn()).toBe(true)
    const exchanges = requests.filter((r) => r.path === '/api/v1/auth/oidc/token')
    expect(exchanges).toHaveLength(1)
    expect(exchanges[0]?.body).toEqual({
      code: 'area-code',
      codeVerifier: 'v'.repeat(43),
      redirectUri: REDIRECT_URI,
    })
    expect(sessionStorage.getItem('area.oidc')).toBeNull()
  })

  it('never follows a next that leaves the site', async () => {
    pendingLogin('//evil.example')
    mockApi({ [TOKEN]: () => json(tokenPair()) })
    const { router } = await renderApp(`${CALLBACK}&code=area-code`)

    await waitFor(() => expect(router.state.location.pathname).toBe('/'))
  })

  it.each([
    ['access_denied', /n'avez pas autorisé/],
    ['account_link_required', /utilise déjà cette adresse/],
    ['email_not_verified', /n'a pas vérifié/],
    ['server_error', /a échoué/],
    ['something_new', /a échoué/],
  ])('explains ?error=%s', async (error, message) => {
    pendingLogin()
    const requests = mockApi({})
    await renderApp(`${CALLBACK}&error=${error}`)

    expect(await screen.findByRole('alert')).toHaveTextContent(message)
    expect(screen.getByRole('link', { name: 'Retour à la connexion' })).toBeInTheDocument()
    expect(requests).toHaveLength(0)
  })

  it.each([
    ['there is no login in progress', `${CALLBACK}&code=area-code`, false],
    ['the state differs', '/auth/callback?state=forged-state-0000&code=area-code', true],
  ])('refuses the code when %s', async (_, path, started) => {
    if (started) pendingLogin()
    const requests = mockApi({})
    await renderApp(path)

    expect(await screen.findByRole('alert')).toHaveTextContent(/n'a pas pu être vérifiée/)
    expect(requests).toHaveLength(0)
    expect(isLoggedIn()).toBe(false)
  })

  it('explains a code the server refuses', async () => {
    pendingLogin()
    mockApi({ [TOKEN]: () => problem(400, 'INVALID_GRANT') })
    await renderApp(`${CALLBACK}&code=used-code`)

    expect(await screen.findByRole('alert')).toHaveTextContent(/n'a pas pu aboutir/)
    expect(isLoggedIn()).toBe(false)
  })
})
