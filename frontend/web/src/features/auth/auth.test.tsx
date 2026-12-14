import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { safeNext } from '@/lib/safe-next'
import { resetSessionForTests } from '@/lib/session'
import { json, mockApi, problem, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'

const EMAIL = 'ada@example.com'
const PASSWORD = 'correct horse battery'
const CATALOG = {
  'GET /api/v1/catalog': () => json({ schemaVersion: '1.0', catalogHash: 'h', services: [] }),
}

beforeEach(async () => {
  resetSessionForTests()
  await i18n.changeLanguage('fr')
})

async function fillRegister(email: string, password: string, confirm = password) {
  await userEvent.type(screen.getByLabelText('Adresse e-mail'), email)
  await userEvent.type(screen.getByLabelText('Mot de passe'), password)
  await userEvent.type(screen.getByLabelText('Confirmer le mot de passe'), confirm)
  await userEvent.click(screen.getByRole('button', { name: 'Créer mon compte' }))
}

async function fillLogin(email: string, password: string) {
  await userEvent.type(screen.getByLabelText('Adresse e-mail'), email)
  await userEvent.type(screen.getByLabelText('Mot de passe'), password)
  await userEvent.click(screen.getByRole('button', { name: 'Se connecter' }))
}

describe('register', () => {
  it('checks the fields before sending anything', async () => {
    const requests = mockApi({})
    await renderApp('/register')

    await fillRegister('not-an-email', 'short', 'other')

    const email = screen.getByLabelText('Adresse e-mail')
    expect(email).toHaveAttribute('aria-invalid', 'true')
    expect(email).toHaveFocus()
    expect(email).toHaveAccessibleDescription(/adresse e-mail valide/)
    expect(screen.getByLabelText('Mot de passe')).toHaveAccessibleDescription(
      /entre 12 et 128 caractères/,
    )
    expect(screen.getByLabelText('Confirmer le mot de passe')).toHaveAccessibleDescription(
      /pas identiques/,
    )
    expect(requests).toHaveLength(0)
  })

  it('creates the account in the page language and offers to resend the e-mail', async () => {
    const requests = mockApi({
      'POST /api/v1/auth/register': () =>
        json(
          {
            id: '0190',
            email: EMAIL,
            emailVerified: false,
            locale: 'en',
            identities: [],
            createdAt: '2026-12-06T00:00:00Z',
          },
          201,
        ),
      'POST /api/v1/auth/verify-email/resend': () => new Response(null, { status: 202 }),
    })
    await i18n.changeLanguage('en')
    await renderApp('/register')

    await userEvent.type(screen.getByLabelText('E-mail address'), EMAIL)
    await userEvent.type(screen.getByLabelText('Password'), PASSWORD)
    await userEvent.type(screen.getByLabelText('Confirm the password'), PASSWORD)
    await userEvent.click(screen.getByRole('button', { name: 'Create my account' }))

    expect(await screen.findByRole('heading', { name: 'Check your inbox' })).toHaveFocus()
    expect(requests[0]).toMatchObject({
      method: 'POST',
      path: '/api/v1/auth/register',
      body: { email: EMAIL, password: PASSWORD, locale: 'en' },
    })

    await userEvent.click(
      screen.getByRole('button', { name: 'Send the confirmation e-mail again' }),
    )
    expect(await screen.findByText(/a new e-mail is on its way/)).toBeInTheDocument()
    expect(requests[1]).toMatchObject({
      path: '/api/v1/auth/verify-email/resend',
      body: { email: EMAIL },
    })
  })

  it('explains EMAIL_TAKEN', async () => {
    mockApi({ 'POST /api/v1/auth/register': () => problem(409, 'EMAIL_TAKEN') })
    await renderApp('/register')

    await fillRegister(EMAIL, PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Un compte utilise déjà cette adresse',
    )
  })

  it('marks the fields named by a 422', async () => {
    mockApi({
      'POST /api/v1/auth/register': () =>
        problem(422, 'VALIDATION_FAILED', {
          errors: [{ location: 'body.email', code: 'INVALID_FORMAT', message: 'Invalid email' }],
        }),
    })
    await renderApp('/register')

    await fillRegister(EMAIL, PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent('Certains champs sont invalides')
    expect(screen.getByLabelText('Adresse e-mail')).toHaveAttribute('aria-invalid', 'true')
    expect(screen.getByLabelText('Mot de passe')).not.toHaveAttribute('aria-invalid')
  })
})

describe('verify e-mail', () => {
  it('confirms the address with the token of the link, once', async () => {
    const requests = mockApi({
      'POST /api/v1/auth/verify-email': () => new Response(null, { status: 204 }),
    })
    await renderApp('/verify-email?token=abc')

    expect(await screen.findByText(/adresse e-mail est confirmée/)).toBeInTheDocument()
    expect(requests).toEqual([expect.objectContaining({ body: { token: 'abc' } })])
  })

  it('explains an invalid or used link', async () => {
    mockApi({ 'POST /api/v1/auth/verify-email': () => problem(400, 'INVALID_TOKEN') })
    await renderApp('/verify-email?token=abc')

    expect(await screen.findByRole('alert')).toHaveTextContent('invalide, expiré ou déjà utilisé')
  })

  it('does not call the API without a token', async () => {
    const requests = mockApi({})
    await renderApp('/verify-email')

    expect(screen.getByRole('alert')).toHaveTextContent('invalide, expiré ou déjà utilisé')
    expect(requests).toHaveLength(0)
  })
})

describe('login', () => {
  it('stores the session and goes back to the requested page', async () => {
    const requests = mockApi({ 'POST /api/v1/auth/login': () => json(tokenPair()), ...CATALOG })
    const { router } = await renderApp('/login?next=%2Fsomewhere%3Fa%3D1')

    await fillLogin(EMAIL, PASSWORD)

    await waitFor(() => expect(router.state.location.pathname).toBe('/somewhere'))
    expect(router.state.location.searchStr).toBe('?a=1')
    expect(requests[0]).toMatchObject({ body: { email: EMAIL, password: PASSWORD } })
    expect(localStorage.getItem('area.refreshToken')).toBe('refresh-1')
    expect(await screen.findByRole('button', { name: 'Se déconnecter' })).toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Se connecter' })).not.toBeInTheDocument()
  })

  it('explains INVALID_CREDENTIALS and moves focus to the message', async () => {
    mockApi({ 'POST /api/v1/auth/login': () => problem(401, 'INVALID_CREDENTIALS') })
    await renderApp('/login')

    await fillLogin(EMAIL, 'wrong password')

    const alert = await screen.findByRole('alert')
    expect(alert).toHaveTextContent('Adresse e-mail ou mot de passe incorrect.')
    await waitFor(() => expect(alert).toHaveFocus())
    expect(localStorage.getItem('area.refreshToken')).toBeNull()
  })

  it('offers to resend the e-mail when the address is not confirmed', async () => {
    mockApi({ 'POST /api/v1/auth/login': () => problem(403, 'EMAIL_NOT_VERIFIED') })
    await renderApp('/login')

    await fillLogin(EMAIL, PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent('pas encore confirmée')
    expect(
      screen.getByRole('button', { name: "Renvoyer l'e-mail de confirmation" }),
    ).toBeInTheDocument()
  })

  it('tells how long to wait after too many attempts', async () => {
    mockApi({
      'POST /api/v1/auth/login': () =>
        problem(429, 'TOO_MANY_ATTEMPTS', {}, { 'Retry-After': '8' }),
    })
    await renderApp('/login')

    await fillLogin(EMAIL, PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent('Réessayez dans 8 secondes.')
  })

  it('tells the user when the server cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => Promise.reject(new TypeError('Failed to fetch'))),
    )
    await renderApp('/login')

    await fillLogin(EMAIL, PASSWORD)

    expect(await screen.findByRole('alert')).toHaveTextContent('Le serveur est injoignable')
  })

  it('only goes back to pages of this site', () => {
    expect(safeNext('/connections')).toBe('/connections')
    expect(safeNext('//evil.example')).toBe('/')
    expect(safeNext('https://evil.example')).toBe('/')
    expect(safeNext('/\\evil.example')).toBe('/')
    expect(safeNext(null)).toBe('/')
  })
})

describe('logout', () => {
  it('revokes the refresh token and forgets the session', async () => {
    const requests = mockApi({
      'POST /api/v1/auth/login': () => json(tokenPair()),
      'POST /api/v1/auth/logout': () => new Response(null, { status: 204 }),
      ...CATALOG,
    })
    const { router } = await renderApp('/login')
    await fillLogin(EMAIL, PASSWORD)

    await userEvent.click(await screen.findByRole('button', { name: 'Se déconnecter' }))

    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
    expect(localStorage.getItem('area.refreshToken')).toBeNull()
    // The public catalog may be read again once logged out: the logout request
    // is the one that matters.
    await waitFor(() =>
      expect(requests.find((request) => request.path === '/api/v1/auth/logout')).toMatchObject({
        path: '/api/v1/auth/logout',
        body: { refreshToken: 'refresh-1' },
      }),
    )
  })
})
