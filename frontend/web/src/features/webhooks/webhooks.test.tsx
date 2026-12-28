import type { Webhook, WebhookPage } from '@area/shared/api/types'
import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { resetSessionForTests, saveTokens } from '@/lib/session'
import { json, mockApi, problem, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'

const WEBHOOK_ID = '0190b7a2-1c1e-7000-8000-000000000001'
const WORKFLOW_ID = '11111111-1111-4111-8111-111111111111'
const CUSTOM_TOKEN = 'a'.repeat(32)
const SECRET = 's'.repeat(16)

function webhook(fields: Partial<Webhook> = {}): Webhook {
  return {
    id: WEBHOOK_ID,
    name: 'Repo events',
    source: 'github',
    hasSecret: true,
    hookUrl: `https://area.test/hooks/${WEBHOOK_ID}`,
    createdAt: '2026-12-01T10:00:00.000Z',
    lastReceivedAt: '2026-12-10T12:00:00Z',
    ...fields,
  }
}

function mockWebhooks(
  items: Webhook[],
  routes: Parameters<typeof mockApi>[0] = {},
  nextCursor: string | null = null,
) {
  const state = { items }
  const requests = mockApi({
    'GET /api/v1/webhooks': () => json({ items: state.items, nextCursor } satisfies WebhookPage),
    [`GET /api/v1/webhooks/${WEBHOOK_ID}/samples`]: () =>
      json({
        items: [{ event: 'push', receivedAt: '2026-12-10T12:00:00Z', body: { ref: 'main' } }],
      }),
    ...routes,
  })
  return { state, requests }
}

async function openActionsMenu(name: string) {
  await userEvent.click(await screen.findByRole('button', { name: `Actions for ${name}` }))
}

async function openCreateModal() {
  await userEvent.click(await screen.findByRole('button', { name: 'New webhook' }))
}

async function submitCreate() {
  await userEvent.click(screen.getByRole('button', { name: 'Create webhook' }))
}

beforeEach(async () => {
  resetSessionForTests()
  saveTokens(tokenPair())
  await i18n.changeLanguage('en')
})

afterEach(() => {
  vi.unstubAllGlobals()
})

describe('webhooks page', () => {
  it('translates the list into French', async () => {
    await i18n.changeLanguage('fr')
    mockWebhooks([webhook({ name: 'Événements' })])
    await renderApp('/webhooks')

    expect(await screen.findByRole('heading', { name: 'Webhooks', level: 1 })).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Dernier appel' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Nouveau webhook' })).toBeInTheDocument()
    expect(screen.getByText('Actif')).toBeInTheDocument()
  })

  it('creates a GitHub webhook with an optional secret in the body', async () => {
    let created: Webhook | undefined
    const { state, requests } = mockWebhooks([], {
      'POST /api/v1/webhooks': async (request) => {
        const body = (await request.clone().json()) as {
          name: string
          source: string
          secret?: string
        }
        created = webhook({ name: body.name, source: 'github', hasSecret: true })
        state.items = [created]
        return json(created, 201)
      },
    })
    await renderApp('/webhooks')
    await openCreateModal()

    await userEvent.type(screen.getByLabelText('Name'), 'GitHub CI')
    await userEvent.type(screen.getByLabelText('Signing secret'), SECRET)
    await submitCreate()

    await waitFor(() => expect(state.items).toHaveLength(1))
    const call = requests.find((r) => r.method === 'POST' && r.path === '/api/v1/webhooks')
    expect(call?.body).toEqual({ name: 'GitHub CI', source: 'github', secret: SECRET })
    expect(await screen.findByText('Webhook “GitHub CI” created.')).toBeInTheDocument()
  })

  it('creates a Linear webhook without a secret when the field is empty', async () => {
    const { requests } = mockWebhooks([], {
      'POST /api/v1/webhooks': async (request) => {
        const body = (await request.clone().json()) as { name: string; source: string }
        return json(
          webhook({ name: body.name, source: 'linear', hasSecret: false, lastReceivedAt: null }),
          201,
        )
      },
    })
    await renderApp('/webhooks')
    await openCreateModal()

    await userEvent.type(screen.getByLabelText('Name'), 'Linear board')
    await userEvent.selectOptions(screen.getByLabelText('Source'), 'linear')
    await submitCreate()

    const call = requests.find((r) => r.method === 'POST')
    expect(call?.body).toEqual({ name: 'Linear board', source: 'linear' })
    expect(screen.queryByLabelText('Signing secret')).not.toBeInTheDocument()
  })

  it('creates a custom webhook without a secret field or body property', async () => {
    const { requests } = mockWebhooks([], {
      'POST /api/v1/webhooks': async (request) => {
        const body = (await request.clone().json()) as Record<string, unknown>
        return json(
          webhook({
            name: body.name as string,
            source: 'custom',
            hasSecret: false,
            hookUrl: `https://area.test/hooks/${WEBHOOK_ID}/${CUSTOM_TOKEN}`,
            lastReceivedAt: null,
          }),
          201,
        )
      },
    })
    await renderApp('/webhooks')
    await openCreateModal()

    await userEvent.type(screen.getByLabelText('Name'), 'Zapier')
    await userEvent.selectOptions(screen.getByLabelText('Source'), 'custom')
    expect(screen.queryByLabelText('Signing secret')).not.toBeInTheDocument()
    await submitCreate()

    const call = requests.find((r) => r.method === 'POST')
    expect(call?.body).toEqual({ name: 'Zapier', source: 'custom' })
    expect(call?.body).not.toHaveProperty('secret')
  })

  it('rotates a custom URL token after confirmation', async () => {
    const custom = webhook({
      source: 'custom',
      name: 'Inbound',
      hookUrl: `https://area.test/hooks/${WEBHOOK_ID}/${CUSTOM_TOKEN}`,
      lastReceivedAt: null,
    })
    const rotated = {
      ...custom,
      hookUrl: `https://area.test/hooks/${WEBHOOK_ID}/${'b'.repeat(32)}`,
    }
    const { requests } = mockWebhooks([custom], {
      [`POST /api/v1/webhooks/${WEBHOOK_ID}/rotate-token`]: () => json(rotated),
    })
    await renderApp('/webhooks')
    await openActionsMenu('Inbound')
    await userEvent.click(screen.getByRole('menuitem', { name: 'View details' }))

    await userEvent.click(await screen.findByRole('button', { name: 'Rotate URL token' }))
    const dialog = screen.getByRole('alertdialog', { name: 'Rotate URL token?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Rotate token' }))

    await waitFor(() => expect(requests.some((r) => r.path.endsWith('/rotate-token'))).toBe(true))
    expect(await screen.findByText('URL token rotated for “Inbound”.')).toBeInTheDocument()
  })

  it('keeps the delete dialog open with workflow links on WEBHOOK_IN_USE', async () => {
    mockWebhooks([webhook()], {
      [`DELETE /api/v1/webhooks/${WEBHOOK_ID}`]: () =>
        problem(409, 'WEBHOOK_IN_USE', {
          workflowIds: [WORKFLOW_ID],
        } as never),
    })
    await renderApp('/webhooks')
    await openActionsMenu('Repo events')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Delete' }))

    const dialog = screen.getByRole('alertdialog', { name: 'Delete webhook?' })
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(
      await within(dialog).findByText(/An enabled workflow still uses this webhook/),
    ).toBeInTheDocument()
    const link = within(dialog).getByRole('link', { name: `Workflow ${WORKFLOW_ID}` })
    expect(link).toHaveAttribute('href', `/workflows/${WORKFLOW_ID}`)
    expect(screen.getByRole('alertdialog', { name: 'Delete webhook?' })).toBeInTheDocument()
  })

  it('falls back to a selectable field when copy is unavailable', async () => {
    const custom = webhook({
      source: 'custom',
      name: 'Copy test',
      hookUrl: `https://area.test/hooks/${WEBHOOK_ID}/${CUSTOM_TOKEN}`,
    })
    mockWebhooks([custom])
    vi.stubGlobal('navigator', { ...navigator, clipboard: undefined })
    await renderApp('/webhooks')
    await openActionsMenu('Copy test')
    await userEvent.click(screen.getByRole('menuitem', { name: 'View details' }))

    await userEvent.click(await screen.findByRole('button', { name: custom.hookUrl }))

    expect(
      await screen.findByText('Copy is not available in this browser. Select the URL below.'),
    ).toBeInTheDocument()
    const input = screen.getByDisplayValue(custom.hookUrl)
    expect(input).toHaveAttribute('readOnly')
  })

  it('shows the full custom URL and copies it on click', async () => {
    const custom = webhook({
      source: 'custom',
      name: 'Copy test',
      hookUrl: `https://area.test/hooks/${WEBHOOK_ID}/${CUSTOM_TOKEN}`,
    })
    const writeText = vi.fn().mockResolvedValue(undefined)
    mockWebhooks([custom])
    vi.stubGlobal('navigator', { ...navigator, clipboard: { writeText } })
    await renderApp('/webhooks')
    await openActionsMenu('Copy test')
    await userEvent.click(screen.getByRole('menuitem', { name: 'View details' }))

    expect(await screen.findByRole('button', { name: custom.hookUrl })).toBeInTheDocument()
    expect(screen.queryByText('ID')).not.toBeInTheDocument()
    expect(screen.queryByRole('heading', { name: 'Custom HTTP client' })).not.toBeInTheDocument()
    expect(screen.getByRole('heading', { name: 'Recent payloads' })).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Show token' })).not.toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Copy' })).not.toBeInTheDocument()
    expect(screen.getByText(custom.hookUrl)).toBeInTheDocument()

    await userEvent.click(screen.getByRole('button', { name: custom.hookUrl }))

    await waitFor(() => expect(writeText).toHaveBeenCalledWith(custom.hookUrl))
    expect(await screen.findByText('URL copied.')).toBeInTheDocument()
  })
})
