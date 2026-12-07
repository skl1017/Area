import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { components as Connector } from '../../api/generated/connector'
import type { components as Workflow } from '../../api/generated/workflow'
import { resetSessionForTests, saveTokens } from '../../auth/session'
import i18n from '../../i18n'
import { redirectTo } from '../../lib/navigation'
import { json, mockApi, problem, tokenPair } from '../../test/api'
import { renderApp } from '../../test/render'

vi.mock('../../lib/navigation', () => ({ redirectTo: vi.fn() }))

type Service = Workflow['schemas']['CatalogService']
type Connection = Connector['schemas']['Connection']

function service(id: string, type: 'oauth2' | 'none' = 'oauth2'): Service {
  return { id, nameKey: `services.${id}.name`, auth: { type, scopes: [] }, nodes: [] }
}

function connection(id: string, svc: string, extra: Partial<Connection> = {}): Connection {
  return {
    id,
    service: svc,
    accountLabel: 'octocat',
    scopes: ['repo'],
    status: 'active',
    createdAt: '2026-12-06T00:00:00Z',
    updatedAt: '2026-12-06T00:00:00Z',
    ...extra,
  }
}

function serve(services: Service[], connections: Connection[], extra = {}) {
  return mockApi({
    'GET /api/v1/catalog': () =>
      json({ schemaVersion: '1.0', catalogHash: `sha256:${'0'.repeat(64)}`, services }),
    'GET /api/v1/catalog/i18n/fr': () =>
      json({ 'services.github.name': 'GitHub', 'services.discord.name': 'Discord' }),
    'GET /api/v1/connections': () => json({ items: connections }),
    ...extra,
  })
}

beforeEach(async () => {
  resetSessionForTests()
  vi.mocked(redirectTo).mockClear()
  await i18n.changeLanguage('fr')
  saveTokens(tokenPair())
})

describe('connections page', () => {
  it('lists the OAuth2 services of the catalog with their connections', async () => {
    serve(
      [service('github'), service('discord'), service('core', 'none')],
      [connection('c1', 'github')],
    )
    renderApp('/connections')

    const github = await screen.findByRole('listitem', { name: 'GitHub' })
    expect(github).toHaveTextContent('Connecté en tant que octocat.')
    expect(
      within(github).getByRole('button', { name: 'Connecter un autre compte GitHub' }),
    ).toBeEnabled()

    const discord = screen.getByRole('listitem', { name: 'Discord' })
    expect(discord).toHaveTextContent('Non connecté.')
    expect(within(discord).getByRole('button', { name: 'Connecter Discord' })).toBeEnabled()

    // Built-in services (auth `none`) have nothing to connect.
    expect(screen.queryByRole('heading', { name: 'core' })).not.toBeInTheDocument()
  })

  it('sends the user to the provider to connect GitHub', async () => {
    const requests = serve([service('github')], [], {
      'POST /api/v1/connections/github/authorize': () =>
        json({ authorizationUrl: 'https://github.com/login/oauth/authorize?state=s' }),
    })
    renderApp('/connections')

    await userEvent.click(await screen.findByRole('button', { name: 'Connecter GitHub' }))

    await waitFor(() =>
      expect(redirectTo).toHaveBeenCalledWith('https://github.com/login/oauth/authorize?state=s'),
    )
    const authorize = requests.find((r) => r.method === 'POST')
    expect(authorize?.body).toEqual({ redirectUri: 'http://localhost:3000/connections/callback' })
    expect(authorize?.headers.get('Authorization')).toBe('Bearer access-1')
  })

  it('offers to reconnect a connection whose access was revoked', async () => {
    serve([service('github')], [connection('c1', 'github', { status: 'paused_auth' })])
    renderApp('/connections')

    const github = await screen.findByRole('listitem', { name: 'GitHub' })
    expect(github).toHaveTextContent("l'accès a expiré ou a été retiré")
    expect(within(github).getByRole('button', { name: 'Reconnecter GitHub' })).toBeInTheDocument()
  })

  it('deletes a connection after confirmation', async () => {
    let items = [connection('c1', 'github')]
    const requests = mockApi({
      'GET /api/v1/catalog': () =>
        json({
          schemaVersion: '1.0',
          catalogHash: `sha256:${'0'.repeat(64)}`,
          services: [service('github')],
        }),
      'GET /api/v1/catalog/i18n/fr': () => json({ 'services.github.name': 'GitHub' }),
      'GET /api/v1/connections': () => json({ items }),
      'DELETE /api/v1/connections/c1': () => {
        items = []
        return new Response(null, { status: 204 })
      },
    })
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderApp('/connections')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Déconnecter octocat (GitHub)' }),
    )

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Déconnecter octocat de GitHub ?'))
    expect(await screen.findByText('Non connecté.')).toBeInTheDocument()
    expect(requests.some((r) => r.method === 'DELETE')).toBe(true)
  })

  it('does nothing when the deletion is not confirmed', async () => {
    const requests = serve([service('github')], [connection('c1', 'github')])
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderApp('/connections')

    await userEvent.click(
      await screen.findByRole('button', { name: 'Déconnecter octocat (GitHub)' }),
    )

    expect(requests.some((r) => r.method === 'DELETE')).toBe(false)
  })

  it('explains a failure to start the connection', async () => {
    serve([service('github')], [], {
      'POST /api/v1/connections/github/authorize': () => problem(404, 'SERVICE_NOT_FOUND'),
    })
    renderApp('/connections')

    await userEvent.click(await screen.findByRole('button', { name: 'Connecter GitHub' }))

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Impossible de démarrer la connexion',
    )
    expect(redirectTo).not.toHaveBeenCalled()
  })

  it('requires an account', () => {
    localStorage.clear()
    resetSessionForTests()
    serve([], [])
    const { router } = renderApp('/connections')

    expect(router.state.location.pathname).toBe('/login')
    expect(router.state.location.search).toBe('?next=%2Fconnections')
  })
})

describe('provider callback', () => {
  it('announces a successful connection', async () => {
    serve([service('github')], [connection('c1', 'github')])
    const { router } = renderApp('/connections/callback?status=connected&connectionId=c1')

    expect(await screen.findByText('Le service est connecté.')).toHaveFocus()
    expect(router.state.location.pathname).toBe('/connections')
  })

  it.each([
    ['access_denied', "vous n'avez pas donné votre accord"],
    ['missing_scopes', 'toutes les autorisations demandées sont nécessaires'],
    ['something_new', 'La connexion a échoué'],
  ])('explains the error %s', async (error, text) => {
    serve([service('github')], [])
    renderApp(`/connections/callback?status=error&error=${error}`)

    expect(await screen.findByRole('alert')).toHaveTextContent(text)
  })
})
