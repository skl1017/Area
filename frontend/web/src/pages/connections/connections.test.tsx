import { screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { clearSession, resetSessionForTests, saveTokens } from '../../auth/session'
import i18n from '../../i18n'
import { json, mockApi, problem, tokenPair } from '../../test/api'
import { renderApp } from '../../test/render'

const PROVIDER_URL = 'https://github.com/login/oauth/authorize?state=abc'

function catalog(types: ('oauth2' | 'none')[]) {
  return {
    'GET /api/v1/catalog': () =>
      json({
        schemaVersion: '1.0',
        catalogHash: 'h',
        services: types.map((type, i) => ({
          id: type === 'none' ? 'core' : i === 0 ? 'github' : `service${i}`,
          nameKey: 'services.x.name',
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
    const { router } = renderApp('/connections')
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('offers a button for each OAuth2 service of the catalog only', async () => {
    mockApi(catalog(['oauth2', 'none']))
    renderApp('/connections')

    expect(await screen.findByRole('button', { name: 'Connecter github' })).toBeEnabled()
    expect(screen.queryByText('core')).not.toBeInTheDocument()
  })

  it('asks the connector for the provider URL, then goes there', async () => {
    const requests = mockApi({
      ...catalog(['oauth2']),
      'POST /api/v1/connections/github/authorize': () => json({ authorizationUrl: PROVIDER_URL }),
    })
    renderApp('/connections')

    await userEvent.click(await screen.findByRole('button', { name: 'Connecter github' }))

    await waitFor(() => expect(assign).toHaveBeenCalledWith(PROVIDER_URL))
    const call = requests.find((r) => r.path === '/api/v1/connections/github/authorize')
    expect(call?.body).toEqual({ redirectUri: 'http://localhost:8081/connections/callback' })
    expect(call?.headers.get('Authorization')).toBe('Bearer access-1')
  })

  it('explains a service that is not configured on the server', async () => {
    mockApi({
      ...catalog(['oauth2']),
      'POST /api/v1/connections/github/authorize': () => problem(404, 'SERVICE_NOT_FOUND'),
    })
    renderApp('/connections')

    await userEvent.click(await screen.findByRole('button', { name: 'Connecter github' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(/pas encore configuré/)
    expect(assign).not.toHaveBeenCalled()
  })
})

describe('connection callback page', () => {
  it('confirms a connected account', async () => {
    mockApi({})
    renderApp('/connections/callback?status=connected&connectionId=0190')
    expect(await screen.findByRole('status')).toHaveTextContent('Votre compte est connecté.')
  })

  it('explains a refusal', async () => {
    mockApi({})
    renderApp('/connections/callback?status=error&error=access_denied')
    expect(await screen.findByRole('alert')).toHaveTextContent(/refusé l'accès/)
  })

  it('treats an unknown error as a server error', async () => {
    mockApi({})
    renderApp('/connections/callback?status=error&error=whatever')
    expect(await screen.findByRole('alert')).toHaveTextContent(/La connexion a échoué/)
  })
})
