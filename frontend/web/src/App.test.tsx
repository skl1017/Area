import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { createMemoryRouter, RouterProvider } from 'react-router'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from './i18n'
import { routes } from './routes'

function renderApp(path = '/') {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const router = createMemoryRouter(routes, { initialEntries: [path] })
  return render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  )
}

function serveCatalog(services: { id: string }[]) {
  const catalog = {
    schemaVersion: '1.0',
    catalogHash: 'hash',
    services: services.map(({ id }) => ({
      id,
      nameKey: `services.${id}.name`,
      auth: { type: 'oauth2', scopes: [] },
      nodes: [],
    })),
  }
  const fetch = vi.fn(async (request: Request) => {
    if (new URL(request.url).pathname === '/api/v1/catalog') {
      return Response.json(catalog)
    }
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
    renderApp()

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Automatisez vos services')
    expect(document.documentElement.lang).toBe('fr')

    await userEvent.selectOptions(screen.getByLabelText('Langue'), 'en')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Automate your services')
    expect(document.documentElement.lang).toBe('en')
    expect(localStorage.getItem('area.lang')).toBe('en')
  })

  it('lists the services of the catalog served by the API', async () => {
    const fetch = serveCatalog([{ id: 'github' }, { id: 'discord' }])
    renderApp()

    const items = await screen.findAllByRole('listitem')
    expect(items.map((item) => item.textContent)).toEqual(['github', 'discord'])
    expect(fetch).toHaveBeenCalledOnce()
    expect(fetch.mock.calls[0][0].url).toBe('http://gateway.test/api/v1/catalog')
  })

  it('tells the user when the server cannot be reached', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch')
      }),
    )
    renderApp()

    expect(await screen.findByRole('alert')).toHaveTextContent('Le serveur est injoignable')
  })

  it('shows a translated 404 page for unknown routes', () => {
    serveCatalog([])
    renderApp('/nowhere')

    expect(screen.getByRole('heading', { level: 1 })).toHaveTextContent('Page introuvable')
  })
})
