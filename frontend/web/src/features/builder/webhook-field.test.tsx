import type { Catalog, CatalogInput, Webhook } from '@area/shared/api/types'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { resetSessionForTests, saveTokens } from '@/lib/session'
import { json, mockApi, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'
import { setMobileViewport } from '@/test/viewport'

const WORKFLOW_ID = '0193a6c4-0000-7000-8000-00000000000a'
const WEBHOOK_A = '0190b7a2-1c1e-7000-8000-000000000001'
const WEBHOOK_B = '0190b7a2-1c1e-7000-8000-000000000002'
const WEBHOOK_MISSING = '0190b7a2-1c1e-7000-8000-000000000099'

function catalogInput(key: string, overrides: Partial<CatalogInput> = {}): CatalogInput {
  return {
    key,
    type: 'string',
    required: true,
    templatable: false,
    secret: false,
    labelKey: `in.${key}`,
    hasOptions: false,
    ...overrides,
  }
}

const CATALOG: Catalog = {
  schemaVersion: '1.0',
  catalogHash: 'h-webhook',
  services: [
    {
      id: 'webhook',
      nameKey: 'services.webhook',
      auth: { type: 'none', scopes: [] },
      nodes: [
        {
          type: 'webhook.received',
          kind: 'trigger',
          version: 1,
          cardinality: 'one',
          nameKey: 'webhook.received.name',
          descriptionKey: 'webhook.received.description',
          inputs: [
            catalogInput('webhookId', {
              labelKey: 'webhook.received.webhookId',
              resource: 'webhook',
              pattern:
                '^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[1-5][0-9a-fA-F]{3}-[89abAB][0-9a-fA-F]{3}-[0-9a-fA-F]{12}$',
            }),
          ],
          outputs: [
            { key: 'event', type: 'string', labelKey: 'out.event' },
            { key: 'body', type: 'object', labelKey: 'out.body' },
          ],
        },
      ],
    },
  ],
}

const LABELS: Record<string, string> = {
  'services.webhook': 'Webhooks',
  'webhook.received.name': 'Webhook received',
  'webhook.received.webhookId': 'Webhook',
}

function webhook(overrides: Partial<Webhook> = {}): Webhook {
  return {
    id: WEBHOOK_A,
    name: 'Repo events',
    source: 'github',
    hasSecret: true,
    hookUrl: `https://area.test/hooks/${WEBHOOK_A}`,
    createdAt: '2026-12-01T10:00:00.000Z',
    lastReceivedAt: null,
    ...overrides,
  }
}

function serve(webhooks: Webhook[], routes: Parameters<typeof mockApi>[0] = {}) {
  return mockApi({
    'GET /api/v1/catalog': () => json(CATALOG),
    'GET /api/v1/catalog/i18n/en': () => json(LABELS),
    'GET /api/v1/connections': () => json({ items: [] }),
    'GET /api/v1/webhooks': () => json({ items: webhooks, nextCursor: null }),
    ...routes,
  })
}

async function chooseWebhookTrigger() {
  await userEvent.click(screen.getByRole('button', { name: 'Choose a trigger' }))
  const picker = await screen.findByRole('heading', { name: /Choose a trigger/ })
  const panel = picker.closest('section')
  if (!panel) throw new Error('picker without section')
  await userEvent.click(within(panel).getByRole('button', { name: 'Webhook received' }))
}

beforeEach(async () => {
  resetSessionForTests()
  saveTokens(tokenPair())
  await i18n.changeLanguage('en')
  setMobileViewport()
  Element.prototype.scrollIntoView = vi.fn()
  Element.prototype.setPointerCapture = vi.fn()
  Element.prototype.releasePointerCapture = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

describe('webhook field in the builder', () => {
  it('lists webhooks and creates one in place', async () => {
    const items = [webhook()]
    const requests = serve(items, {
      'POST /api/v1/webhooks': async (request) => {
        const body = (await request.json()) as { name: string; source: string }
        const created = webhook({ id: WEBHOOK_B, name: body.name })
        items.push(created)
        return json(created, 201)
      },
    })

    const u = userEvent.setup()
    await renderApp('/workflows/new')

    await chooseWebhookTrigger()
    const select = await screen.findByLabelText(/Webhook \(required\)/)
    expect(select).toHaveValue('')
    await u.selectOptions(select, WEBHOOK_A)
    expect(select).toHaveValue(WEBHOOK_A)

    await u.click(screen.getByRole('button', { name: 'New webhook' }))
    await u.type(screen.getByLabelText('Name'), 'Alerts')
    await u.click(screen.getByRole('button', { name: 'Create webhook' }))

    await waitFor(() => expect(select).toHaveValue(WEBHOOK_B))
    expect(screen.queryByRole('dialog', { name: 'Create a webhook' })).toBeNull()
    expect(requests.some((r) => r.method === 'POST' && r.path === '/api/v1/webhooks')).toBe(true)
  })

  it('keeps an unknown webhook id and warns', async () => {
    serve([webhook()], {
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () =>
        json({
          id: WORKFLOW_ID,
          name: 'Hooks',
          version: 1,
          enabled: false,
          status: 'ready',
          createdAt: '2026-12-14T10:00:00Z',
          updatedAt: '2026-12-14T10:00:00Z',
          trigger: {
            type: 'webhook.received',
            config: { webhookId: WEBHOOK_MISSING },
            position: { x: 0, y: 0 },
          },
          nodes: [],
          edges: [],
        }),
    })

    const u = userEvent.setup()
    await renderApp(`/workflows/${WORKFLOW_ID}`)
    await u.click(screen.getByRole('button', { name: 'Edit Webhook received (trigger)' }))

    const select = await screen.findByLabelText(/Webhook \(required\)/)
    expect(select).toHaveValue(WEBHOOK_MISSING)
    expect(screen.getByText(WEBHOOK_MISSING, { exact: false })).toBeInTheDocument()
    expect(screen.getByText(/missing or belongs to someone else/i)).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Manage your webhooks' })).toHaveAttribute(
      'href',
      '/webhooks',
    )
  })
})
