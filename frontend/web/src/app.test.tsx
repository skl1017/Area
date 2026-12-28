import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { renderApp } from '@/test/render'

function serveCatalog(services: { id: string; auth?: 'oauth2' | 'none' }[]) {
  const catalog = {
    schemaVersion: '1.0',
    catalogHash: 'hash',
    services: services.map(({ id, auth = 'oauth2' }) => ({
      id,
      nameKey: `services.${id}.name`,
      auth: { type: auth, scopes: [] },
      nodes: [],
    })),
  }
  const names: Record<string, Record<string, string>> = {
    fr: {
      'services.github.name': 'GitHub (fr)',
      'services.core.name': 'Intégré',
      'services.webhook.name': 'Webhooks',
    },
    en: { 'services.github.name': 'GitHub (en)' },
  }
  const fetch = vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname
    if (path === '/api/v1/catalog') return Response.json(catalog)
    const locale = path.match(/^\/api\/v1\/catalog\/i18n\/(\w+)$/)?.[1]
    if (locale && names[locale]) return Response.json(names[locale])
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return fetch
}

describe('web app', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('fr')
  })

  it('renders in French and switches to English, including <html lang>', async () => {
    serveCatalog([])
    await renderApp()

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Automatisez vos services')
    expect(document.documentElement.lang).toBe('fr')
    expect(document.title).toBe('Automatisez vos services · AREA')

    await userEvent.selectOptions(screen.getByLabelText('Langue'), 'en')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Automate your services')
    expect(document.documentElement.lang).toBe('en')
    expect(document.title).toBe('Automate your services · AREA')
    expect(localStorage.getItem('area.lang')).toBe('en')
  })

  it('lists the services of the catalog served by the API, named in the page language', async () => {
    const fetch = serveCatalog([{ id: 'github' }, { id: 'discord' }])
    await renderApp()

    // A service without a translation is shown by its id.
    expect(
      await screen.findByRole('heading', { name: 'Fonctionne avec vos outils' }),
    ).toBeInTheDocument()
    expect(await screen.findAllByText('GitHub (fr)')).not.toHaveLength(0)
    const services = within(screen.getByRole('list', { name: 'Fonctionne avec vos outils' }))
    expect(services.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'GitHub (fr)',
      'discord',
    ])
    const urls = fetch.mock.calls.map(([request]) => request.url)
    expect(urls).toContain('http://gateway.test/api/v1/catalog')
    expect(urls).toContain('http://gateway.test/api/v1/catalog/i18n/fr')

    await userEvent.selectOptions(screen.getByLabelText('Langue'), 'en')

    expect(
      await screen.findByRole('heading', { name: 'Works with your tools' }),
    ).toBeInTheDocument()
    expect(await screen.findAllByText('GitHub (en)')).not.toHaveLength(0)
  })

  it('lists only third-party services, without a connect shortcut on the showcase', async () => {
    serveCatalog([{ id: 'core', auth: 'none' }, { id: 'github' }, { id: 'webhook', auth: 'none' }])
    await renderApp()

    expect(await screen.findAllByText('GitHub (fr)')).not.toHaveLength(0)
    const services = within(screen.getByRole('list', { name: 'Fonctionne avec vos outils' }))
    expect(services.getAllByRole('listitem').map((item) => item.textContent)).toEqual([
      'GitHub (fr)',
    ])
    expect(screen.queryByText('Intégré')).not.toBeInTheDocument()
    expect(screen.queryByText('Webhooks')).not.toBeInTheDocument()
    expect(screen.queryByRole('link', { name: 'Connecter GitHub (fr)' })).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { level: 3, name: 'GitHub (fr)' })).not.toBeInTheDocument()
    expect(document.querySelector('svg')).toBeTruthy()
    expect(screen.queryByText('GH')).not.toBeInTheDocument()
  })

  it('tells the user when the server cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    await renderApp()

    expect(await screen.findByRole('alert')).toHaveTextContent('Le serveur est injoignable')
  })

  it('shows a translated 404 page for unknown routes', async () => {
    serveCatalog([])
    await renderApp('/nowhere')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Page introuvable')
  })
})
