import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { clearSession, resetSessionForTests, saveTokens } from '@/lib/session'
import { json, mockApi, problem, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'

const PROVIDER_URL = 'https://github.com/login/oauth/authorize?state=abc'
const CONNECTION_ID = '0190b7a2-1c1e-7000-8000-000000000001'

function connection(status: 'active' | 'paused_auth' = 'active') {
  return {
    id: CONNECTION_ID,
    service: 'github',
    accountLabel: 'octocat',
    scopes: ['repo'],
    status,
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  }
}

function connections(...items: ReturnType<typeof connection>[]) {
  return { 'GET /api/v1/connections': () => json({ items }) }
}

// `magic`: an auth type added to the contract after this client.
function catalog(types: ('oauth2' | 'none' | 'magic')[]) {
  return {
    'GET /api/v1/catalog': () =>
      json({
        schemaVersion: '1.0',
        catalogHash: 'h',
        services: types.map((type, i) => ({
          id: type === 'none' ? 'core' : i === 0 ? 'github' : `service${i}`,
          nameKey: i === 0 ? 'services.github.name' : 'services.x.name',
          auth: { type, scopes: [] },
          nodes: [],
        })),
      }),
  }
}

let assign: ReturnType<typeof vi.fn>

beforeEach(async () => {
  resetSessionForTests()
  saveTokens(tokenPair())
  await i18n.changeLanguage('fr')
  assign = vi.fn()
  vi.stubGlobal('location', { ...window.location, origin: 'http://localhost:8081', assign })
})

describe('connections page', () => {
  it('sends a logged-out user to the login page', async () => {
    clearSession()
    mockApi({})
    const { router } = await renderApp('/connections')
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('shows an empty state and lists OAuth2 services in the add dialog only', async () => {
    mockApi({ ...catalog(['oauth2', 'none', 'magic']), ...connections() })
    await renderApp('/connections')

    expect(await screen.findByText('Aucun compte connecté pour le moment.')).toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'github', level: 2 })).not.toBeInTheDocument()
    await userEvent.click(screen.getByRole('button', { name: 'Ajouter une connexion' }))
    const dialog = await screen.findByRole('dialog')
    expect(within(dialog).getByRole('button', { name: 'Connecter github' })).toBeEnabled()
    expect(within(dialog).queryByText('core')).not.toBeInTheDocument()
    expect(within(dialog).queryByText('service2')).not.toBeInTheDocument()
  })

  it('connects a catalog service from the logged-in Services page', async () => {
    const requests = mockApi({
      ...catalog(['oauth2']),
      ...connections(),
      'GET /api/v1/auth/me': () => json({ id: '0190', email: 'ada@example.com' }),
      'GET /api/v1/catalog/i18n/fr': () => json({ 'services.github.name': 'GitHub' }),
      'POST /api/v1/connections/github/authorize': () => json({ authorizationUrl: PROVIDER_URL }),
    })
    await renderApp('/')

    await userEvent.click(await screen.findByRole('link', { name: 'Connecter GitHub' }))

    await waitFor(() => expect(assign).toHaveBeenCalledWith(PROVIDER_URL))
    expect(requests.some((r) => r.path === '/api/v1/connections/github/authorize')).toBe(true)
  })

  it('starts connecting the service named in the URL, then drops the param', async () => {
    const requests = mockApi({
      ...catalog(['oauth2']),
      ...connections(),
      'POST /api/v1/connections/github/authorize': () => json({ authorizationUrl: PROVIDER_URL }),
    })
    const { router } = await renderApp('/connections?service=github')

    await waitFor(() => expect(assign).toHaveBeenCalledWith(PROVIDER_URL))
    expect(requests.some((r) => r.path === '/api/v1/connections/github/authorize')).toBe(true)
    expect(router.state.location.search).toEqual({})
  })

  it('ignores a service id that the catalog cannot connect', async () => {
    const requests = mockApi({
      ...catalog(['oauth2']),
      ...connections(),
    })
    const { router } = await renderApp('/connections?service=unknown')

    expect(await screen.findByText('Aucun compte connecté pour le moment.')).toBeInTheDocument()
    expect(requests.some((r) => r.path.includes('/authorize'))).toBe(false)
    await waitFor(() => expect(router.state.location.search).toEqual({}))
  })

  it('asks the connector for the provider URL, then goes there', async () => {
    const requests = mockApi({
      ...catalog(['oauth2']),
      ...connections(),
      'POST /api/v1/connections/github/authorize': () => json({ authorizationUrl: PROVIDER_URL }),
    })
    await renderApp('/connections')

    await userEvent.click(await screen.findByRole('button', { name: 'Ajouter une connexion' }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Connecter github' }),
    )

    await waitFor(() => expect(assign).toHaveBeenCalledWith(PROVIDER_URL))
    const call = requests.find((r) => r.path === '/api/v1/connections/github/authorize')
    expect(call?.body).toEqual({ redirectUri: 'http://localhost:8081/connections/callback' })
    expect(call?.headers.get('Authorization')).toBe('Bearer access-1')
  })

  it('explains a service that is not configured on the server', async () => {
    mockApi({
      ...catalog(['oauth2']),
      ...connections(),
      'POST /api/v1/connections/github/authorize': () => problem(404, 'SERVICE_NOT_FOUND'),
    })
    await renderApp('/connections')

    await userEvent.click(await screen.findByRole('button', { name: 'Ajouter une connexion' }))
    await userEvent.click(
      within(await screen.findByRole('dialog')).getByRole('button', { name: 'Connecter github' }),
    )

    expect(await screen.findByText(/pas encore configuré/)).toBeInTheDocument()
    expect(assign).not.toHaveBeenCalled()
  })

  it('shows the connected account under the translated service name', async () => {
    mockApi({
      ...catalog(['oauth2']),
      ...connections(connection()),
      'GET /api/v1/catalog/i18n/fr': () => json({ 'services.github.name': 'GitHub' }),
    })
    await renderApp('/connections')

    expect(await screen.findByRole('heading', { name: 'GitHub' })).toBeInTheDocument()
    expect(screen.getByText('octocat')).toBeInTheDocument()
    expect(screen.getByText('Connecté')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Connecter GitHub' })).not.toBeInTheDocument()
  })

  it('offers to reconnect an account whose access was lost', async () => {
    const requests = mockApi({
      ...catalog(['oauth2']),
      ...connections(connection('paused_auth')),
      'POST /api/v1/connections/github/authorize': () => json({ authorizationUrl: PROVIDER_URL }),
    })
    await renderApp('/connections')

    expect(await screen.findByText('Accès perdu')).toBeInTheDocument()
    await userEvent.click(
      screen.getByRole('button', { name: 'Reconnecter le compte github octocat' }),
    )

    await waitFor(() => expect(assign).toHaveBeenCalledWith(PROVIDER_URL))
    expect(requests.some((r) => r.path === '/api/v1/connections/github/authorize')).toBe(true)
  })

  it('disconnects an account only once confirmed', async () => {
    let items = [connection()]
    const requests = mockApi({
      ...catalog(['oauth2']),
      'GET /api/v1/connections': () => json({ items }),
      [`DELETE /api/v1/connections/${CONNECTION_ID}`]: () => {
        items = []
        return new Response(null, { status: 204 })
      },
    })
    await renderApp('/connections')
    const disconnect = await screen.findByRole('button', {
      name: 'Déconnecter le compte github octocat',
    })

    await userEvent.click(disconnect)
    await userEvent.click(await screen.findByRole('button', { name: 'Annuler' }))
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false)
    await waitFor(() => expect(disconnect).toHaveFocus())

    await userEvent.click(disconnect)
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Déconnecter' }))

    expect(await screen.findByText('Aucun compte connecté pour le moment.')).toBeInTheDocument()
    expect(await screen.findByText('Compte déconnecté.')).toBeInTheDocument()
    expect(screen.queryByText('octocat')).not.toBeInTheDocument()
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Ajouter une connexion' })).toHaveFocus(),
    )
  })

  it('says when an account could not be disconnected', async () => {
    mockApi({
      ...catalog(['oauth2']),
      ...connections(connection()),
      [`DELETE /api/v1/connections/${CONNECTION_ID}`]: () => problem(500, 'SERVER_ERROR'),
    })
    await renderApp('/connections')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Déconnecter le compte github octocat' }),
    )
    const dialog = await screen.findByRole('alertdialog')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Déconnecter' }))

    expect(await screen.findByText(/erreur inattendue/)).toBeInTheDocument()
    expect(screen.getByText('octocat')).toBeInTheDocument()
  })
})

describe('connection callback page', () => {
  it('confirms a connected account', async () => {
    mockApi({})
    await renderApp('/connections/callback?status=connected&connectionId=0190')
    expect(await screen.findByRole('status')).toHaveTextContent('Votre compte est connecté.')
  })

  it('explains missing permissions', async () => {
    mockApi({})
    await renderApp('/connections/callback?status=error&error=missing_scopes')
    expect(await screen.findByRole('alert')).toHaveTextContent(/autorisations demandées/)
  })

  it('explains a refusal', async () => {
    mockApi({})
    await renderApp('/connections/callback?status=error&error=access_denied')
    expect(await screen.findByRole('alert')).toHaveTextContent(/refusé l'accès/)
  })

  it('treats an unknown error as a server error', async () => {
    mockApi({})
    await renderApp('/connections/callback?status=error&error=whatever')
    expect(await screen.findByRole('alert')).toHaveTextContent(/La connexion a échoué/)
  })
})
