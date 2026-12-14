import type { Catalog, Run, RunPage, RunSummary, Workflow } from '@area/shared/api/types'
import { screen, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import i18n from '@/i18n'
import { resetSessionForTests, saveTokens } from '@/lib/session'
import { json, mockApi, problem, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'

const WORKFLOW_ID = '0193a6c4-0000-7000-8000-000000000002'
const GONE_ID = '0193a6c4-0000-7000-8000-000000000003'
const RUN_ID = '0193a6c4-0000-7000-8000-000000000010'
const OLD_RUN_ID = '0193a6c4-0000-7000-8000-000000000011'

const CATALOG: Catalog = {
  schemaVersion: '1.0',
  catalogHash: 'h',
  services: [
    {
      id: 'discord',
      nameKey: 'services.discord.name',
      auth: { type: 'oauth2', scopes: [] },
      nodes: [
        {
          type: 'discord.send_message',
          kind: 'reaction',
          version: 1,
          cardinality: 'one',
          nameKey: 'discord.send_message.name',
          descriptionKey: 'discord.send_message.description',
          inputs: [],
          outputs: [],
        },
      ],
    },
  ],
}

function summary(fields: Partial<RunSummary> = {}): RunSummary {
  return {
    id: RUN_ID,
    workflowId: WORKFLOW_ID,
    workflowVersion: 3,
    mode: 'live',
    status: 'succeeded',
    triggerEventKey: '123456:opened',
    createdAt: '2026-12-10T12:00:00Z',
    startedAt: '2026-12-10T12:00:01Z',
    finishedAt: '2026-12-10T12:00:02Z',
    durationMs: 1200,
    ...fields,
  }
}

function run(fields: Partial<Run> = {}): Run {
  return {
    ...summary(),
    status: 'failed',
    error: { nodeId: 'node_2', code: 'MISSING_VALUE', message: 'input "content" is required' },
    steps: [
      {
        nodeId: 'trigger',
        nodeType: 'github.issue_opened',
        status: 'succeeded',
        attempt: 1,
        itemsIn: [],
        itemsOut: [{ title: 'Login broken' }],
        truncated: false,
        error: null,
        startedAt: '2026-12-10T12:00:01Z',
        finishedAt: '2026-12-10T12:00:01Z',
        durationMs: 40,
      },
      {
        nodeId: 'node_2',
        nodeType: 'discord.send_message',
        status: 'failed',
        attempt: 2,
        itemsIn: [{ channelId: '1122', token: '***' }],
        itemsOut: [],
        truncated: true,
        error: { code: 'MISSING_VALUE', message: 'input "content" is required', retryable: false },
        startedAt: '2026-12-10T12:00:01Z',
        finishedAt: '2026-12-10T12:00:02Z',
        durationMs: 300,
      },
    ],
    ...fields,
  }
}

function mockRuns(routes: Parameters<typeof mockApi>[0] = {}) {
  const queries: URLSearchParams[] = []
  const requests = mockApi({
    'GET /api/v1/runs': (request) => {
      queries.push(new URL(request.url).searchParams)
      return json({
        items: [summary(), summary({ id: OLD_RUN_ID, workflowId: GONE_ID, mode: 'test' })],
        nextCursor: null,
      } satisfies RunPage)
    },
    [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () =>
      json({ id: WORKFLOW_ID, name: 'Issues to Discord' } as Workflow),
    [`GET /api/v1/workflows/${GONE_ID}`]: () => problem(404, 'NOT_FOUND'),
    'GET /api/v1/catalog': () => json(CATALOG),
    'GET /api/v1/catalog/i18n/en': () => json({ 'discord.send_message.name': 'Send a message' }),
    ...routes,
  })
  return { queries, requests }
}

beforeEach(async () => {
  resetSessionForTests()
  saveTokens(tokenPair())
  await i18n.changeLanguage('en')
})

describe('runs list', () => {
  it('shows each run with its workflow, status, mode and a link to its details', async () => {
    mockRuns()
    await renderApp('/runs')

    const table = await screen.findByRole('table', { name: 'Runs' })
    const [, latest, old] = within(table).getAllByRole('row')
    if (!latest || !old) throw new Error('expected two run rows')

    expect(await within(latest).findByText('Issues to Discord')).toBeInTheDocument()
    expect(within(latest).getByText('Succeeded')).toBeInTheDocument()
    expect(within(latest).getByText('Live')).toBeInTheDocument()
    expect(within(latest).getByText('1.2 s')).toBeInTheDocument()
    expect(within(latest).getByRole('link', { name: /Dec 10, 2026/ })).toHaveAttribute(
      'href',
      `/runs/${RUN_ID}`,
    )
    expect(await within(old).findByText('Deleted workflow')).toBeInTheDocument()
    expect(within(old).getByText('Test')).toBeInTheDocument()
  })

  it('lists the runs of one workflow and links back to every run', async () => {
    const { queries } = mockRuns()
    await renderApp(`/runs?workflowId=${WORKFLOW_ID}`)

    expect(await screen.findByText('Runs of “Issues to Discord”.')).toBeInTheDocument()
    expect(queries.at(-1)?.get('workflowId')).toBe(WORKFLOW_ID)
    expect(screen.getByRole('link', { name: 'All runs' })).toHaveAttribute('href', '/runs')
  })

  it('says when there is no run yet', async () => {
    mockRuns({ 'GET /api/v1/runs': () => json({ items: [], nextCursor: null }) })
    await renderApp('/runs')

    expect(await screen.findByText('No run yet')).toBeInTheDocument()
  })
})

describe('run details', () => {
  it('shows the run, its error and each step with its inputs and outputs', async () => {
    mockRuns({ [`GET /api/v1/runs/${RUN_ID}`]: () => json(run()) })
    await renderApp(`/runs/${RUN_ID}`)

    expect(await screen.findByRole('heading', { name: 'Run details' })).toBeInTheDocument()
    expect(screen.getByText(RUN_ID)).toBeInTheDocument()
    expect(await screen.findByRole('link', { name: 'Issues to Discord' })).toHaveAttribute(
      'href',
      `/workflows/${WORKFLOW_ID}`,
    )
    expect(screen.getByRole('alert')).toHaveTextContent(
      'The run stopped: MISSING_VALUE, input "content" is required',
    )

    const steps = within(within(screen.getByRole('region', { name: 'Steps' })).getByRole('list'))
    const [trigger, send] = steps.getAllByRole('listitem')
    if (!trigger || !send) throw new Error('expected two steps')
    expect(within(trigger).getByRole('heading', { name: 'github.issue_opened' })).toBeVisible()
    expect(within(trigger).getByRole('button', { name: 'Inputs · 0 items' })).toBeDisabled()
    expect(within(send).getByRole('heading', { name: 'Send a message' })).toBeVisible()
    expect(within(send).getByText('Attempt 2')).toBeInTheDocument()
    expect(within(send).getByText(/Some inputs or outputs were cut/)).toBeInTheDocument()

    await userEvent.click(within(trigger).getByRole('button', { name: 'Outputs · 1 item' }))
    expect(within(trigger).getByText(/"title": "Login broken"/)).toBeVisible()
    await userEvent.click(within(send).getByRole('button', { name: 'Inputs · 1 item' }))
    expect(within(send).getByText(/"token": "\*\*\*"/)).toBeVisible()
  })

  it('shows at once that a run does not exist', async () => {
    const { requests } = mockRuns({
      [`GET /api/v1/runs/${RUN_ID}`]: () => problem(404, 'NOT_FOUND'),
    })
    await renderApp(`/runs/${RUN_ID}`)

    expect(
      await screen.findByText('This item does not exist or is no longer available.'),
    ).toBeVisible()
    expect(requests.filter((r) => r.path === `/api/v1/runs/${RUN_ID}`)).toHaveLength(1)
  })

  it('follows a run that is not finished yet', async () => {
    const running = run({ status: 'running', error: null, steps: [] })
    const done = run({ status: 'succeeded', error: null, steps: [] })
    let current = running
    mockRuns({
      [`GET /api/v1/runs/${RUN_ID}`]: () => json(current),
      [`GET /api/v1/runs/${RUN_ID}/events`]: () => {
        current = done
        return new Response(`event: run\ndata: ${JSON.stringify(done)}\n\n`, {
          headers: { 'Content-Type': 'text/event-stream' },
        })
      },
    })
    await renderApp(`/runs/${RUN_ID}`)

    expect(await screen.findByText('Succeeded')).toBeInTheDocument()
    expect(screen.queryByText('Running')).not.toBeInTheDocument()
    expect(screen.getByText('No step has started yet.')).toBeInTheDocument()
  })
})
