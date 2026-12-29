import type { Catalog, CatalogInput, Connection, Workflow } from '@area/shared/api/types'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { resetSessionForTests, saveTokens } from '@/lib/session'
import { json, mockApi, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'
import { setMobileViewport } from '@/test/viewport'

const WORKFLOW_ID = '0193a6c4-0000-7000-8000-00000000000a'
const WEBHOOK_ID = '0190b7a2-1c1e-7000-8000-000000000001'
const CONNECTION = '0193a6c4-6f2e-7c3a-9d41-2b7f0e1a5c10'

function input(key: string, overrides: Partial<CatalogInput> = {}): CatalogInput {
  return {
    key,
    type: 'string',
    required: false,
    templatable: true,
    secret: false,
    labelKey: `in.${key}`,
    hasOptions: false,
    ...overrides,
  }
}

const CATALOG: Catalog = {
  schemaVersion: '1.0',
  catalogHash: 'h-ref',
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
            input('webhookId', {
              required: true,
              templatable: false,
              resource: 'webhook',
              labelKey: 'webhook.received.webhookId',
            }),
          ],
          outputs: [
            { key: 'event', type: 'string', labelKey: 'out.event' },
            { key: 'body', type: 'object', labelKey: 'out.body' },
          ],
        },
      ],
    },
    {
      id: 'discord',
      nameKey: 'services.discord',
      auth: { type: 'oauth2', scopes: ['bot'] },
      nodes: [
        {
          type: 'discord.send_message',
          kind: 'reaction',
          version: 1,
          cardinality: 'many',
          requires: { connection: 'discord', scopes: ['bot'] },
          nameKey: 'discord.send_message.name',
          descriptionKey: 'discord.send_message.description',
          inputs: [input('content', { required: true, labelKey: 'in.content' })],
          outputs: [],
        },
      ],
    },
  ],
}

const LABELS: Record<string, string> = {
  'services.webhook': 'Webhooks',
  'webhook.received.name': 'Webhook received',
  'webhook.received.webhookId': 'Webhook',
  'services.discord': 'Discord',
  'discord.send_message.name': 'Send message',
  'in.content': 'Message',
  'out.event': 'Event',
  'out.body': 'Body',
}

function workflow(): Workflow {
  return {
    id: WORKFLOW_ID,
    name: 'Notify',
    version: 1,
    enabled: false,
    status: 'ready',
    createdAt: '2026-12-14T10:00:00Z',
    updatedAt: '2026-12-14T10:00:00Z',
    trigger: {
      type: 'webhook.received',
      config: { webhookId: WEBHOOK_ID },
      position: { x: 0, y: 0 },
    },
    nodes: [
      {
        id: 'node_1',
        type: 'discord.send_message',
        connectionId: CONNECTION,
        config: { content: '' },
        position: { x: 0, y: 200 },
      },
    ],
    edges: [{ from: 'trigger', to: 'node_1' }],
  }
}

function connection(): Connection {
  return {
    id: CONNECTION,
    service: 'discord',
    accountLabel: 'bot',
    scopes: ['bot'],
    status: 'active',
    createdAt: '2026-12-01T10:00:00.000Z',
    updatedAt: '2026-12-01T10:00:00.000Z',
  }
}

type SampleFixture = { event: string; body: unknown; receivedAt: string }

const DEFAULT_SAMPLES: SampleFixture[] = [
  {
    event: 'ping',
    body: { issue: { title: 'Hello webhook' } },
    receivedAt: '2026-12-20T10:00:00.000Z',
  },
]

function serve(options: { samples?: SampleFixture[] } = {}) {
  const samples = options.samples ?? DEFAULT_SAMPLES
  return mockApi({
    'GET /api/v1/catalog': () => json(CATALOG),
    'GET /api/v1/catalog/i18n/en': () => json(LABELS),
    [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
    'GET /api/v1/connections': () => json({ items: [connection()] }),
    'GET /api/v1/webhooks': () =>
      json({
        items: [
          {
            id: WEBHOOK_ID,
            name: 'Alerts',
            source: 'custom',
            hasSecret: false,
            hookUrl: `https://area.test/hooks/${WEBHOOK_ID}/tok`,
            createdAt: '2026-12-01T10:00:00.000Z',
            lastReceivedAt: '2026-12-20T10:00:00.000Z',
          },
        ],
        nextCursor: null,
      }),
    [`GET /api/v1/webhooks/${WEBHOOK_ID}/samples`]: () => json({ items: samples }),
  })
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

describe('reference picker webhook samples', () => {
  it('inserts a path from stored webhook samples', async () => {
    serve()
    const u = userEvent.setup()
    await renderApp(`/workflows/${WORKFLOW_ID}`)

    await u.click(screen.getByRole('button', { name: 'Edit Send message (node_1)' }))
    const field = screen.getByLabelText('Message (required)')
    await u.click(
      screen.getByRole('button', { name: 'Insert a value from an earlier step into “Message”' }),
    )

    const listbox = await screen.findByRole('listbox')
    await waitFor(() =>
      expect(
        within(listbox).getByRole('option', { name: /body\.issue\.title/ }),
      ).toBeInTheDocument(),
    )
    await u.click(within(listbox).getByRole('option', { name: /body\.issue\.title/ }))

    await waitFor(() => expect(field).toHaveValue('{{ trigger.body.issue.title }}'))
  })

  it('inserts an indexed array path from webhook samples', async () => {
    serve({
      samples: [
        {
          event: 'form.submit',
          body: { fields: [{ value: 'rayan@example.com' }] },
          receivedAt: '2026-12-20T10:00:00.000Z',
        },
      ],
    })
    const u = userEvent.setup()
    await renderApp(`/workflows/${WORKFLOW_ID}`)

    await u.click(screen.getByRole('button', { name: 'Edit Send message (node_1)' }))
    const field = screen.getByLabelText('Message (required)')
    await u.click(
      screen.getByRole('button', { name: 'Insert a value from an earlier step into “Message”' }),
    )

    const listbox = await screen.findByRole('listbox')
    await waitFor(() =>
      expect(
        within(listbox).getByRole('option', { name: /body\.fields\[0\]\.value/ }),
      ).toBeInTheDocument(),
    )
    await u.click(within(listbox).getByRole('option', { name: /body\.fields\[0\]\.value/ }))

    await waitFor(() => expect(field).toHaveValue('{{ trigger.body.fields[0].value }}'))
  })
})
