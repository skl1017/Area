import { screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it } from 'vitest'
import type { components as RunComponents } from '../../api/generated/run'
import type { components as WorkflowComponents } from '../../api/generated/workflow'
import { clearSession, resetSessionForTests, saveTokens } from '../../auth/session'
import i18n from '../../i18n'
import { json, mockApi, problem, tokenPair } from '../../test/api'
import { renderApp } from '../../test/render'

type RunSummary = RunComponents['schemas']['RunSummary']
type Run = RunComponents['schemas']['Run']
type RunPage = RunComponents['schemas']['RunPage']
type WorkflowPage = WorkflowComponents['schemas']['WorkflowPage']

const WORKFLOW_ID = '0193b3a0-0000-7000-8000-000000000001'
const RUN_ID = '0193b3a0-0000-7000-8000-0000000000a1'

function summary(id: string, extra: Partial<RunSummary> = {}): RunSummary {
  return {
    id,
    workflowId: WORKFLOW_ID,
    workflowVersion: 2,
    mode: 'live',
    status: 'succeeded',
    triggerEventKey: '42:opened',
    createdAt: '2026-12-13T10:00:00Z',
    startedAt: '2026-12-13T10:00:01Z',
    finishedAt: '2026-12-13T10:00:03Z',
    durationMs: 2000,
    ...extra,
  }
}

const workflows = {
  'GET /api/v1/workflows': () =>
    json({
      items: [
        {
          id: WORKFLOW_ID,
          name: 'Issue vers Discord',
          enabled: true,
          version: 2,
          status: 'ready',
          triggerType: 'github.issue_opened',
          updatedAt: '2026-12-13T09:00:00Z',
        },
      ],
      nextCursor: null,
    } satisfies WorkflowPage),
}

function runPage(items: RunSummary[], nextCursor: string | null = null) {
  return json({ items, nextCursor } satisfies RunPage)
}

function failedRun(): Run {
  return {
    ...summary(RUN_ID, { status: 'failed' }),
    error: { nodeId: 'node_3', code: 'MISSING_VALUE', message: 'title is required' },
    steps: [
      {
        nodeId: 'node_1',
        nodeType: 'github.issue_opened',
        status: 'succeeded',
        attempt: 1,
        itemsIn: [],
        itemsOut: [{ title: 'Bug' }],
        truncated: false,
        error: null,
        startedAt: '2026-12-13T10:00:01Z',
        finishedAt: '2026-12-13T10:00:01Z',
        durationMs: 100,
      },
      {
        nodeId: 'node_3',
        nodeType: 'discord.send_message',
        status: 'failed',
        attempt: 1,
        itemsIn: [{ webhookUrl: '***', content: 'Bug' }],
        itemsOut: [],
        truncated: true,
        error: { code: 'MISSING_VALUE', message: 'title is required', retryable: false },
        startedAt: '2026-12-13T10:00:02Z',
        finishedAt: '2026-12-13T10:00:03Z',
        durationMs: 900,
      },
    ],
  }
}

beforeEach(async () => {
  resetSessionForTests()
  saveTokens(tokenPair())
  await i18n.changeLanguage('fr')
})

describe('runs list', () => {
  it('sends a logged-out user to the login page', async () => {
    clearSession()
    mockApi({})
    const { router } = renderApp('/runs')
    await waitFor(() => expect(router.state.location.pathname).toBe('/login'))
  })

  it('lists the runs with their workflow, status and a link to the detail', async () => {
    const requests = mockApi({
      ...workflows,
      'GET /api/v1/runs': () => runPage([summary(RUN_ID, { status: 'failed', mode: 'test' })]),
    })
    renderApp('/runs')

    const row = (await screen.findByText('Issue vers Discord (v2)')).closest('tr') as HTMLElement
    expect(within(row).getByText('Échoué')).toBeInTheDocument()
    expect(within(row).getByText('Test')).toBeInTheDocument()
    expect(within(row).getByRole('link')).toHaveAttribute('href', `/runs/${RUN_ID}`)
    const call = requests.find((r) => r.path === '/api/v1/runs')
    expect(call?.headers.get('Authorization')).toBe('Bearer access-1')
  })

  it('says when there is no run yet', async () => {
    mockApi({ ...workflows, 'GET /api/v1/runs': () => runPage([]) })
    renderApp('/runs')
    expect(await screen.findByText(/Aucun run pour le moment/)).toBeInTheDocument()
  })

  it('loads the next page with the cursor, without duplicates', async () => {
    const cursors: (string | null)[] = []
    mockApi({
      ...workflows,
      'GET /api/v1/runs': (request) => {
        const cursor = new URL(request.url).searchParams.get('cursor')
        cursors.push(cursor)
        return cursor === 'page-2'
          ? runPage([summary('run-b'), summary('run-c')])
          : runPage([summary('run-a'), summary('run-b')], 'page-2')
      },
    })
    renderApp('/runs')

    await userEvent.click(await screen.findByRole('button', { name: 'Afficher plus de runs' }))

    await waitFor(() => expect(screen.getAllByRole('row')).toHaveLength(4)) // header + 3 runs
    expect(cursors).toEqual([null, 'page-2'])
    expect(screen.queryByRole('button', { name: 'Afficher plus de runs' })).not.toBeInTheDocument()
  })

  it('filters on the status chosen', async () => {
    const statuses: (string | null)[] = []
    mockApi({
      ...workflows,
      'GET /api/v1/runs': (request) => {
        statuses.push(new URL(request.url).searchParams.get('status'))
        return runPage([summary(RUN_ID)])
      },
    })
    const { router } = renderApp('/runs')

    await userEvent.selectOptions(await screen.findByLabelText('Statut'), 'Échoué')

    await waitFor(() => expect(statuses).toContain('failed'))
    expect(router.state.location.search).toBe('?status=failed')
  })
})

describe('run detail', () => {
  it('shows the steps in order with their inputs, outputs and errors', async () => {
    mockApi({
      ...workflows,
      [`GET /api/v1/runs/${RUN_ID}`]: () => json(failedRun()),
    })
    renderApp(`/runs/${RUN_ID}`)

    expect(
      await screen.findByRole('heading', { name: 'Run de Issue vers Discord' }),
    ).toBeInTheDocument()
    expect(screen.getByRole('alert')).toHaveTextContent(
      "Le run s'est arrêté à l'étape node_3 : MISSING_VALUE, title is required",
    )

    const steps = within(screen.getByRole('list')).getAllByRole('listitem')
    expect(steps.map((step) => within(step).getByRole('heading').textContent)).toEqual([
      'github.issue_opened (node_1)',
      'discord.send_message (node_3)',
    ])
    expect(steps[0]).toHaveTextContent('"title": "Bug"')
    expect(steps[1]).toHaveTextContent('"webhookUrl": "***"')
    expect(steps[1]).toHaveTextContent('Elle ne sera pas retentée.')
    expect(steps[1]).toHaveTextContent(/tronquées/)
    expect(within(steps[1] as HTMLElement).getByText('Entrée (1 élément)')).toBeInTheDocument()
  })

  it('says when the run does not exist', async () => {
    mockApi({
      ...workflows,
      [`GET /api/v1/runs/${RUN_ID}`]: () => problem(422, 'VALIDATION_FAILED'),
    })
    renderApp(`/runs/${RUN_ID}`)

    expect(await screen.findByRole('alert')).toHaveTextContent('Ce run est introuvable.')
    expect(screen.getByRole('link', { name: "Retour à l'historique" })).toHaveAttribute(
      'href',
      '/runs',
    )
  })
})
