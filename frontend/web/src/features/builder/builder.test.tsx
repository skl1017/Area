import type { Problem } from '@area/shared/api/problem'
import type {
  Catalog,
  CatalogInput,
  Connection,
  Run,
  Workflow,
  WorkflowInput,
} from '@area/shared/api/types'
import { act, fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { resetSessionForTests, saveTokens } from '@/lib/session'
import { json, mockApi, problem, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'
import { setMobileViewport } from '@/test/viewport'

const WORKFLOW_ID = '0193a6c4-0000-7000-8000-00000000000a'
const RUN_ID = '0193a6c4-0000-7000-8000-0000000000ff'
const GITHUB = '0193a6c4-6f2e-7c3a-9d41-2b7f0e1a5c10'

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
  catalogHash: 'h',
  services: [
    {
      id: 'core',
      nameKey: 'services.core',
      auth: { type: 'none', scopes: [] },
      nodes: [
        {
          type: 'core.condition',
          kind: 'condition',
          version: 1,
          cardinality: 'one',
          nameKey: 'core.condition.name',
          descriptionKey: 'core.condition.description',
          inputs: [
            input('left'),
            input('operator', {
              required: true,
              templatable: false,
              options: [
                { value: 'eq', labelKey: 'op.eq' },
                { value: 'contains', labelKey: 'op.contains' },
              ],
            }),
            input('right'),
          ],
          outputs: [{ key: 'result', type: 'boolean', labelKey: 'out.result' }],
        },
      ],
    },
    {
      id: 'github',
      nameKey: 'services.github',
      auth: { type: 'oauth2', scopes: ['repo'] },
      nodes: [
        {
          type: 'github.issue_opened',
          kind: 'trigger',
          version: 1,
          cardinality: 'one',
          requires: { connection: 'github', scopes: ['repo'] },
          nameKey: 'github.issue_opened.name',
          descriptionKey: 'github.issue_opened.description',
          inputs: [input('repo', { required: true, templatable: false })],
          outputs: [
            { key: 'number', type: 'number', labelKey: 'out.number' },
            { key: 'title', type: 'string', labelKey: 'out.title' },
          ],
        },
        {
          type: 'github.comment_issue',
          kind: 'reaction',
          version: 1,
          cardinality: 'one',
          requires: { connection: 'github', scopes: ['repo'] },
          nameKey: 'github.comment_issue.name',
          descriptionKey: 'github.comment_issue.description',
          inputs: [
            input('repo', { required: true }),
            input('issueNumber', { type: 'number', required: true }),
            input('body', { required: true }),
            input('token', { secret: true, templatable: false }),
          ],
          outputs: [{ key: 'url', type: 'url', labelKey: 'out.url' }],
        },
      ],
    },
  ],
}

const LABELS: Record<string, string> = {
  'services.core': 'Built-in',
  'services.github': 'GitHub',
  'core.condition.name': 'Condition',
  'github.issue_opened.name': 'Issue opened',
  'github.comment_issue.name': 'Comment on issue',
  'in.repo': 'Repository',
  'in.issueNumber': 'Issue number',
  'in.body': 'Comment',
  'in.token': 'Token',
  'in.left': 'Value',
  'in.operator': 'Operator',
  'in.right': 'Compared to',
  'op.eq': 'equals',
  'op.contains': 'contains',
  'out.number': 'Number',
  'out.title': 'Title',
  'out.url': 'Link',
  'out.result': 'Result',
}

function connection(overrides: Partial<Connection> = {}): Connection {
  return {
    id: GITHUB,
    service: 'github',
    accountLabel: 'octocat',
    scopes: ['repo'],
    status: 'active',
    createdAt: '2026-12-14T10:00:00Z',
    updatedAt: '2026-12-14T10:00:00Z',
    ...overrides,
  }
}

const comment = (id: string, body = 'Seen') => ({
  id,
  type: 'github.comment_issue',
  connectionId: GITHUB,
  config: { repo: 'acme/api', issueNumber: '{{ trigger.number }}', body },
  position: { x: 0, y: 0 },
})

// trigger → node_1 → node_2 → node_3
function workflow(overrides: Partial<Workflow> = {}): Workflow {
  return {
    id: WORKFLOW_ID,
    name: 'Triage',
    enabled: false,
    version: 2,
    status: 'ready',
    trigger: {
      type: 'github.issue_opened',
      connectionId: GITHUB,
      config: { repo: 'acme/api' },
      position: { x: 0, y: 0 },
    },
    nodes: [comment('node_1'), comment('node_2'), comment('node_3')],
    edges: [
      { from: 'trigger', to: 'node_1' },
      { from: 'node_1', to: 'node_2' },
      { from: 'node_2', to: 'node_3' },
    ],
    createdAt: '2026-12-14T10:00:00Z',
    updatedAt: '2026-12-14T10:00:00Z',
    ...overrides,
  }
}

function saved(input: WorkflowInput, overrides: Partial<Workflow> = {}): Workflow {
  return { ...workflow(), ...input, version: 1, ...overrides }
}

type Routes = Parameters<typeof mockApi>[0]

function serve(routes: Routes = {}, connections: Connection[] = [connection()]) {
  return mockApi({
    'GET /api/v1/catalog': () => json(CATALOG),
    'GET /api/v1/catalog/i18n/en': () => json(LABELS),
    'GET /api/v1/connections': () => json({ items: connections }),
    ...routes,
  })
}

function run(overrides: Partial<Run> = {}): Run {
  return {
    id: RUN_ID,
    workflowId: WORKFLOW_ID,
    workflowVersion: 2,
    mode: 'test',
    status: 'running',
    triggerEventKey: null,
    createdAt: '2026-12-14T10:00:00Z',
    startedAt: '2026-12-14T10:00:01Z',
    finishedAt: null,
    durationMs: null,
    error: null,
    steps: [],
    ...overrides,
  }
}

function step(nodeId: string, status: Run['steps'][number]['status']): Run['steps'][number] {
  return {
    nodeId,
    nodeType: nodeId === 'trigger' ? 'github.issue_opened' : 'github.comment_issue',
    status,
    attempt: 1,
    itemsIn: [],
    itemsOut: [],
    truncated: false,
    error: null,
    startedAt: null,
    finishedAt: null,
    durationMs: null,
  }
}

function sse(...runs: Run[]): Response {
  const body = runs.map((r) => `event: run\ndata: ${JSON.stringify(r)}\n\n`).join(': ping\n\n')
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
}

// A 422 of workflow-service, whose errors carry the `nodeId`.
function workflowProblem(extra: Pick<Problem, 'errors'>): Response {
  const body: Problem = {
    type: '/problems/workflow-invalid',
    title: 'WORKFLOW_INVALID',
    status: 422,
    code: 'WORKFLOW_INVALID',
    ...extra,
  }
  return new Response(JSON.stringify(body), {
    status: 422,
    headers: { 'Content-Type': 'application/problem+json' },
  })
}

function lastBody(requests: ReturnType<typeof mockApi>, method: string, path: string) {
  const sent = requests.filter((r) => r.method === method && r.path === path)
  return sent.at(-1)?.body
}

const user = () => userEvent.setup()

// The list item of a step, by its name and id.
function stepItem(name: string, id: string): HTMLElement {
  return screen.getByRole('listitem', { name: `${name} (${id})` })
}

async function chooseInPicker(name: string) {
  const picker = await screen.findByRole('heading', { name: /Choose a (trigger|step)/ })
  const panel = picker.closest('section')
  if (!panel) throw new Error('picker without section')
  await userEvent.click(within(panel).getByRole('button', { name }))
}

beforeEach(async () => {
  resetSessionForTests()
  saveTokens(tokenPair())
  await i18n.changeLanguage('en')
  // cmdk scrolls the active option into view; jsdom does not implement it.
  Element.prototype.scrollIntoView = vi.fn()
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    },
  )
})

describe('list mode', () => {
  beforeEach(() => setMobileViewport())

  it('builds a trigger, a condition and four reactions, then creates the workflow', async () => {
    const requests = serve({
      'POST /api/v1/workflows': async (request) =>
        json(saved((await request.json()) as WorkflowInput, { id: WORKFLOW_ID }), 201),
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
    })
    const { router } = await renderApp('/workflows/new')
    const u = user()

    // No React Flow on a small screen: the list is the only mode.
    expect(screen.queryByRole('tab', { name: 'Graph' })).not.toBeInTheDocument()

    await u.type(screen.getByLabelText(/Name of the workflow/), 'Triage')
    await u.click(screen.getByRole('button', { name: 'Choose a trigger' }))
    await chooseInPicker('Issue opened')

    // The editor of the new step takes the focus; the only account is chosen.
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Issue opened', level: 2 })).toHaveFocus(),
    )
    expect(screen.getByLabelText('Account')).toHaveValue(GITHUB)
    await u.type(screen.getByLabelText('Repository (required)'), 'acme/api')

    await u.click(screen.getByRole('button', { name: 'Add a step' }))
    await chooseInPicker('Condition')
    await u.selectOptions(screen.getByLabelText('Operator (required)'), 'contains')

    // Four reactions on the true branch, each after the previous one.
    await u.click(screen.getByRole('button', { name: 'Add a step: If true' }))
    for (let n = 1; n <= 4; n++) {
      if (n > 1) {
        await u.click(
          screen.getByRole('button', {
            name: `Add a step after “Comment on issue (node_${n - 1})”`,
          }),
        )
      }
      await chooseInPicker('Comment on issue')
      await u.type(screen.getByLabelText('Repository (required)'), 'acme/api')
      await u.type(screen.getByLabelText('Issue number (required)'), '7')
      await u.type(screen.getByLabelText('Comment (required)'), `step ${n}`)
    }

    // The condition cannot be added twice.
    await u.click(screen.getByRole('button', { name: 'Add a step: If false' }))
    expect(await screen.findByRole('button', { name: 'Condition' })).toBeDisabled()
    await u.click(screen.getByRole('button', { name: 'Cancel' }))

    await u.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(router.state.location.pathname).toBe(`/workflows/${WORKFLOW_ID}`))
    const body = lastBody(requests, 'POST', '/api/v1/workflows') as WorkflowInput
    expect(body.name).toBe('Triage')
    expect(body.trigger).toMatchObject({
      type: 'github.issue_opened',
      connectionId: GITHUB,
      config: { repo: 'acme/api' },
    })
    expect(body.nodes.map((n) => n.id)).toEqual(['cond_1', 'node_1', 'node_2', 'node_3', 'node_4'])
    expect(body.nodes[4]).toMatchObject({
      type: 'github.comment_issue',
      connectionId: GITHUB,
      config: { repo: 'acme/api', issueNumber: '7', body: 'step 4' },
    })
    expect(body.edges).toEqual(
      expect.arrayContaining([
        { from: 'trigger', to: 'cond_1' },
        { from: 'cond_1', to: 'node_1', branch: 'true' },
        { from: 'node_1', to: 'node_2' },
        { from: 'node_2', to: 'node_3' },
        { from: 'node_3', to: 'node_4' },
      ]),
    )
    expect(body.edges).toHaveLength(5)
    // Every step keeps a position, so the graph looks the same when reopened.
    expect([body.trigger, ...body.nodes].every((n) => n.position)).toBe(true)
  }, 15_000) // heavy UI test, slower when workspaces run in parallel on CI

  it('moves and removes steps with the keyboard, keeping the chain linked', async () => {
    const requests = serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
      [`PUT /api/v1/workflows/${WORKFLOW_ID}`]: async (request) =>
        json(saved((await request.json()) as WorkflowInput, { version: 3 })),
    })
    await renderApp(`/workflows/${WORKFLOW_ID}`)
    const u = user()

    const up = screen.getByRole('button', { name: 'Move “Comment on issue (node_3)” up' })
    up.focus()
    await u.keyboard('{Enter}')
    // The focus stays on the button while the step can still go up.
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Move “Comment on issue (node_3)” up' }),
      ).toHaveFocus(),
    )
    expect(screen.getByRole('status', { name: '' })).toHaveTextContent('moved up')

    screen.getByRole('button', { name: 'Remove “Comment on issue (node_1)”' }).focus()
    await u.keyboard('{Enter}')
    expect(screen.queryByRole('listitem', { name: 'Comment on issue (node_1)' })).toBeNull()

    await u.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() =>
      expect(lastBody(requests, 'PUT', `/api/v1/workflows/${WORKFLOW_ID}`)).toBeDefined(),
    )
    const body = lastBody(requests, 'PUT', `/api/v1/workflows/${WORKFLOW_ID}`) as WorkflowInput
    expect(body.nodes.map((n) => n.id)).toEqual(['node_2', 'node_3'])
    expect(body.edges).toEqual(
      expect.arrayContaining([
        { from: 'trigger', to: 'node_3' },
        { from: 'node_3', to: 'node_2' },
      ]),
    )
    expect(body.edges).toHaveLength(2)
  })

  it('makes room for a step inserted between steps that have a position', async () => {
    const column = workflow()
    column.nodes = column.nodes.map((node, i) => ({
      ...node,
      position: { x: 0, y: 140 * (i + 1) },
    }))
    const requests = serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(column),
      [`PUT /api/v1/workflows/${WORKFLOW_ID}`]: async (request) =>
        json(saved((await request.json()) as WorkflowInput, { version: 3 })),
    })
    await renderApp(`/workflows/${WORKFLOW_ID}`)
    const u = user()

    await u.click(
      screen.getByRole('button', { name: 'Add a step after “Comment on issue (node_1)”' }),
    )
    await chooseInPicker('Comment on issue')
    await u.type(screen.getByLabelText('Repository (required)'), 'acme/api')
    await u.type(screen.getByLabelText('Issue number (required)'), '7')
    await u.type(screen.getByLabelText('Comment (required)'), 'between')
    await u.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() =>
      expect(lastBody(requests, 'PUT', `/api/v1/workflows/${WORKFLOW_ID}`)).toBeDefined(),
    )
    const body = lastBody(requests, 'PUT', `/api/v1/workflows/${WORKFLOW_ID}`) as WorkflowInput
    expect(Object.fromEntries(body.nodes.map((n) => [n.id, n.position?.y]))).toEqual({
      node_1: 140,
      node_4: 280,
      node_2: 420,
      node_3: 560,
    })
  })

  it('refuses to save an incomplete workflow and lists the problems', async () => {
    const requests = serve()
    await renderApp('/workflows/new')
    const u = user()

    await u.click(screen.getByRole('button', { name: 'Save' }))

    const summary = await screen.findByRole('alert')
    await waitFor(() => expect(summary).toHaveFocus())
    expect(summary).toHaveTextContent('Choose a trigger.')
    expect(summary).toHaveTextContent('Give the workflow a name.')
    expect(requests.some((r) => r.method === 'POST')).toBe(false)
  })

  it('places the errors of a 422 on the step and the input they concern', async () => {
    serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
      [`PUT /api/v1/workflows/${WORKFLOW_ID}`]: () =>
        workflowProblem({
          errors: [
            {
              location: 'body.nodes[1].config.body',
              code: 'TEMPLATE_UNKNOWN_KEY',
              message: 'unknown key',
              nodeId: 'node_2',
            },
          ],
        }),
    })
    vi.spyOn(console, 'error').mockImplementation(() => {})
    await renderApp(`/workflows/${WORKFLOW_ID}`)
    const u = user()

    await u.clear(screen.getByLabelText(/Name of the workflow/))
    await u.type(screen.getByLabelText(/Name of the workflow/), 'Triage 2')
    await u.click(screen.getByRole('button', { name: 'Save' }))

    const summary = await screen.findByRole('alert')
    await waitFor(() => expect(summary).toHaveFocus())
    await u.click(within(summary).getByRole('button', { name: 'Comment on issue: 1 problem' }))

    const field = screen.getByLabelText('Comment (required)')
    expect(field).toHaveAccessibleDescription(/does not provide this value/)
    expect(field).toBeInvalid()
    expect(within(stepItem('Comment on issue', 'node_2')).getByText('1 problem')).toBeVisible()

    // Fixing the input clears the server's error at once.
    await u.type(field, '!')
    expect(field).not.toHaveAccessibleDescription(/does not provide this value/)
  })

  it('offers only the outputs of the steps before the edited one', async () => {
    serve({ [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()) })
    await renderApp(`/workflows/${WORKFLOW_ID}`)
    const u = user()

    await u.click(screen.getByRole('button', { name: 'Edit Comment on issue (node_2)' }))
    const comment = screen.getByLabelText('Comment (required)')
    await u.clear(comment)
    await u.type(comment, 'See ')
    await u.click(
      screen.getByRole('button', { name: 'Insert a value from an earlier step into “Comment”' }),
    )

    const listbox = await screen.findByRole('listbox')
    const options = within(listbox).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual([
      'Link{{ node_1.url }}',
      'Number{{ trigger.number }}',
      'Title{{ trigger.title }}',
    ])
    await u.click(within(listbox).getByRole('option', { name: /node_1\.url/ }))

    await waitFor(() => expect(comment).toHaveFocus())
    expect(comment).toHaveValue('See {{ node_1.url }}')
  })

  it('says when an account lacks permissions and leads to the connections page', async () => {
    serve({ [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()) }, [
      connection({ scopes: [] }),
    ])
    await renderApp(`/workflows/${WORKFLOW_ID}`)
    const u = user()

    await u.click(screen.getByRole('button', { name: 'Edit Issue opened (trigger)' }))
    const account = await screen.findByLabelText('Account')
    expect(
      within(account).getByRole('option', { name: 'octocat (missing permissions)' }),
    ).toBeInTheDocument()

    await u.click(screen.getByRole('button', { name: 'Save' }))
    expect(account).toHaveAccessibleDescription(/does not grant every permission/)
    expect(screen.getByRole('link', { name: 'Manage your connections' })).toHaveAttribute(
      'href',
      '/connections',
    )
  })

  it('renders a field for a type it does not know, and masks a secret one', async () => {
    const catalog = structuredClone(CATALOG)
    const node = catalog.services[1]?.nodes[1]
    node?.inputs.push(input('when', { type: 'duration' as 'string', templatable: false }))
    serve({
      'GET /api/v1/catalog': () => json(catalog),
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
    })
    await renderApp(`/workflows/${WORKFLOW_ID}`)

    await userEvent.click(screen.getByRole('button', { name: 'Edit Comment on issue (node_1)' }))
    expect(screen.getByLabelText('when')).toHaveAttribute('type', 'text')
    expect(screen.getByLabelText('Token')).toHaveAttribute('type', 'password')
  })
})

describe('saved workflow', () => {
  beforeEach(() => setMobileViewport())

  it('explains a workflow that needs an update and waits for a save to test it', async () => {
    serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow({ status: 'needs_update' })),
    })
    await renderApp(`/workflows/${WORKFLOW_ID}`)

    expect(screen.getByText('This workflow needs an update')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Test' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Test' })).toHaveAccessibleDescription(
      'Save the workflow again to test it.',
    )
    expect(screen.getByRole('switch', { name: 'Enabled' })).toBeDisabled()
  })

  it('enables the workflow', async () => {
    const requests = serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
      [`POST /api/v1/workflows/${WORKFLOW_ID}/enable`]: () => json(workflow({ enabled: true })),
    })
    await renderApp(`/workflows/${WORKFLOW_ID}`)

    await userEvent.click(screen.getByRole('switch', { name: 'Enabled' }))

    await waitFor(() =>
      expect(requests.some((r) => r.path === `/api/v1/workflows/${WORKFLOW_ID}/enable`)).toBe(true),
    )
  })

  it('tests a webhook workflow with the cached sample', async () => {
    const webhookId = '0190b7a2-1c1e-7000-8000-000000000001'
    const requests = serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () =>
        json(
          workflow({
            trigger: {
              type: 'webhook.received',
              config: { webhookId },
              position: { x: 0, y: 0 },
            },
          }),
        ),
      [`GET /api/v1/webhooks/${webhookId}/samples`]: () =>
        json({
          items: [
            {
              event: 'default',
              body: { formName: 'Université' },
              receivedAt: '2026-12-28T02:28:31Z',
            },
          ],
        }),
      [`POST /api/v1/workflows/${WORKFLOW_ID}/test`]: () =>
        json({ runId: RUN_ID, workflowId: WORKFLOW_ID, version: 2 }, 202),
      [`GET /api/v1/runs/${RUN_ID}/events`]: () =>
        sse(run({ status: 'succeeded', steps: [step('trigger', 'succeeded')] })),
      [`GET /api/v1/runs/${RUN_ID}`]: () =>
        json(run({ status: 'succeeded', steps: [step('trigger', 'succeeded')] })),
    })
    const { queryClient } = await renderApp(`/workflows/${WORKFLOW_ID}`)
    queryClient.setQueryData(['webhooks', 'detail', webhookId, 'samples'], {
      items: [
        {
          event: 'default',
          body: { formName: 'Université' },
          receivedAt: '2026-12-28T02:28:31Z',
        },
      ],
    })

    await userEvent.click(screen.getByRole('button', { name: 'Test' }))

    expect(await screen.findByText(`Run ID: ${RUN_ID}`)).toBeInTheDocument()
    expect(requests.find((r) => r.path.endsWith('/test'))?.body).toEqual({
      triggerData: { event: 'default', body: { formName: 'Université' } },
    })
    expect(requests.filter((r) => r.path.endsWith('/samples'))).toHaveLength(0)
  })

  it('tests the workflow and shows each step live from the event stream', async () => {
    const final = run({
      status: 'succeeded',
      durationMs: 120,
      steps: [step('trigger', 'succeeded'), step('node_1', 'succeeded'), step('node_2', 'skipped')],
    })
    const requests = serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
      [`POST /api/v1/workflows/${WORKFLOW_ID}/test`]: () =>
        json({ runId: RUN_ID, workflowId: WORKFLOW_ID, version: 2 }, 202),
      [`GET /api/v1/runs/${RUN_ID}/events`]: () =>
        sse(run({ steps: [step('trigger', 'running')] }), final),
      [`GET /api/v1/runs/${RUN_ID}`]: () => json(final),
    })
    await renderApp(`/workflows/${WORKFLOW_ID}`)

    await userEvent.click(screen.getByRole('button', { name: 'Test' }))

    const panel = await screen.findByRole('region', { name: 'Test run' })
    await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent('Succeeded'))
    expect(
      within(panel)
        .getAllByRole('listitem')
        .map((li) => li.textContent),
    ).toEqual([
      expect.stringContaining('Succeeded'),
      expect.stringContaining('Succeeded'),
      expect.stringContaining('Skipped'),
    ])
    expect(within(stepItem('Comment on issue', 'node_2')).getByText('Skipped')).toBeVisible()
    const stream = requests.find((r) => r.path === `/api/v1/runs/${RUN_ID}/events`)
    expect(stream?.headers.get('Authorization')).toBe('Bearer access-1')
    expect(stream?.headers.get('Accept')).toBe('text/event-stream')
  })

  it('polls the run when the event stream cannot be read', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
      [`POST /api/v1/workflows/${WORKFLOW_ID}/test`]: () =>
        json({ runId: RUN_ID, workflowId: WORKFLOW_ID, version: 2 }, 202),
      [`GET /api/v1/runs/${RUN_ID}/events`]: () => problem(503, 'UNAVAILABLE'),
      [`GET /api/v1/runs/${RUN_ID}`]: () =>
        json(run({ status: 'failed', steps: [step('trigger', 'failed')] })),
    })
    await renderApp(`/workflows/${WORKFLOW_ID}`)

    await userEvent.click(screen.getByRole('button', { name: 'Test' }))

    const panel = await screen.findByRole('region', { name: 'Test run' })
    await waitFor(() => expect(within(panel).getByRole('status')).toHaveTextContent('Failed'))
    expect(within(panel).getByText(/refreshes every second/)).toBeInTheDocument()
  })

  it('locks the editor while a save is in flight', async () => {
    let release = () => {}
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
      [`PUT /api/v1/workflows/${WORKFLOW_ID}`]: async (request) => {
        const input = (await request.json()) as WorkflowInput
        await pending
        return json(saved(input, { version: 3 }))
      },
    })
    await renderApp(`/workflows/${WORKFLOW_ID}`)
    const u = user()
    const name = screen.getByLabelText(/Name of the workflow/)

    await u.type(name, ' v2')
    await u.click(screen.getByRole('button', { name: 'Save' }))

    await waitFor(() => expect(name).toBeDisabled())
    expect(
      screen.getByRole('button', { name: 'Remove “Comment on issue (node_1)”' }),
    ).toBeDisabled()
    expect(name.closest('[inert]')).not.toBeNull()
    await u.type(name, ' lost')
    expect(name).toHaveValue('Triage v2')

    release()
    await waitFor(() => expect(name).toBeEnabled())
    expect(name.closest('[inert]')).toBeNull()
    expect(screen.queryByText(/was saved elsewhere/)).not.toBeInTheDocument()
  })

  it('waits for the latest version before opening a cached workflow', async () => {
    serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () =>
        json(workflow({ version: 5, name: 'Latest' })),
    })
    const { router, queryClient } = await renderApp('/workflows/new')
    queryClient.setQueryData(['workflows', 'detail', WORKFLOW_ID], workflow(), { updatedAt: 0 })
    const seen: string[] = []
    const observer = new MutationObserver(() => {
      const field = screen.queryByLabelText(/Name of the workflow/)
      if (field instanceof HTMLInputElement) seen.push(field.value)
    })
    observer.observe(document.body, { childList: true, subtree: true })

    await router.navigate({ to: '/workflows/$workflowId', params: { workflowId: WORKFLOW_ID } })

    await screen.findByDisplayValue('Latest')
    observer.disconnect()
    expect(seen).not.toContain('Triage')
  })

  it('follows a newer version while the draft is untouched', async () => {
    serve({ [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()) })
    const { queryClient } = await renderApp(`/workflows/${WORKFLOW_ID}`)

    act(() => {
      queryClient.setQueryData(
        ['workflows', 'detail', WORKFLOW_ID],
        workflow({ version: 3, name: 'Renamed elsewhere' }),
      )
    })

    expect(await screen.findByDisplayValue('Renamed elsewhere')).toBeInTheDocument()
    expect(screen.getByText('Version 3')).toBeInTheDocument()
    expect(screen.queryByText(/was saved elsewhere/)).not.toBeInTheDocument()
  })

  it('keeps a changed draft when a newer version arrives, and says so', async () => {
    serve({ [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()) })
    const { queryClient } = await renderApp(`/workflows/${WORKFLOW_ID}`)
    const u = user()
    const name = screen.getByLabelText(/Name of the workflow/)

    await u.type(name, ' mine')
    act(() => {
      queryClient.setQueryData(
        ['workflows', 'detail', WORKFLOW_ID],
        workflow({ version: 3, name: 'Renamed elsewhere' }),
      )
    })

    expect(await screen.findByText('Version 3 was saved elsewhere')).toBeInTheDocument()
    expect(name).toHaveValue('Triage mine')
    expect(screen.getByText('Version 2')).toBeInTheDocument()

    await u.click(screen.getByRole('button', { name: 'Discard my changes and load version 3' }))
    expect(name).toHaveValue('Renamed elsewhere')
    expect(screen.queryByText(/was saved elsewhere/)).not.toBeInTheDocument()
  })

  it('asks before leaving with unsaved changes', async () => {
    serve({ [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()) })
    const { router } = await renderApp(`/workflows/${WORKFLOW_ID}`)
    const u = user()

    await u.type(screen.getByLabelText(/Name of the workflow/), ' v2')
    // On a small screen the navigation sits in the menu sheet.
    await u.click(await screen.findByRole('button', { name: 'Menu' }))
    fireEvent.click(await screen.findByRole('link', { name: 'Connections' }))

    const dialog = await screen.findByRole('alertdialog', { name: 'Leave without saving?' })
    await u.click(within(dialog).getByRole('button', { name: 'Cancel' }))
    expect(router.state.location.pathname).toBe(`/workflows/${WORKFLOW_ID}`)

    await u.click(await screen.findByRole('button', { name: 'Menu' }))
    fireEvent.click(await screen.findByRole('link', { name: 'Connections' }))
    await u.click(await screen.findByRole('button', { name: 'Leave' }))
    await waitFor(() => expect(router.state.location.pathname).toBe('/connections'))
  })
})

describe('graph mode', () => {
  it('does not delete the selected step while a save is in flight', async () => {
    let release = () => {}
    const pending = new Promise<void>((resolve) => {
      release = resolve
    })
    serve({
      [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()),
      [`PUT /api/v1/workflows/${WORKFLOW_ID}`]: async (request) => {
        const input = (await request.json()) as WorkflowInput
        await pending
        return json(saved(input, { version: 3 }))
      },
    })
    await renderApp(`/workflows/${WORKFLOW_ID}`)
    const u = user()
    const graph = await screen.findByRole('tabpanel', { name: 'Graph' })
    await waitFor(() => expect(graph.querySelector('.react-flow__node')).not.toBeNull())
    const steps = () => within(graph).queryAllByText('Comment on issue')

    fireEvent.click(within(graph).getAllByText('Comment on issue')[0] as HTMLElement)
    await u.type(screen.getByLabelText(/Name of the workflow/), ' v2')
    await u.click(screen.getByRole('button', { name: 'Save' }))
    await waitFor(() => expect(screen.getByLabelText(/Name of the workflow/)).toBeDisabled())
    await u.keyboard('{Backspace>}')
    await u.keyboard('{/Backspace}')

    expect(steps()).toHaveLength(3)
    release()
    await waitFor(() => expect(screen.getByLabelText(/Name of the workflow/)).toBeEnabled())

    // The same key does delete it once the save is over.
    await u.keyboard('{Backspace>}')
    await waitFor(() => expect(steps()).toHaveLength(2))
    await u.keyboard('{/Backspace}')
  })

  it('loads the canvas on demand on a large screen and keeps the list one tab away', async () => {
    serve({ [`GET /api/v1/workflows/${WORKFLOW_ID}`]: () => json(workflow()) })
    await renderApp(`/workflows/${WORKFLOW_ID}`)

    expect(screen.getByRole('tab', { name: 'Graph', selected: true })).toBeInTheDocument()
    const graph = await screen.findByRole('tabpanel', { name: 'Graph' })
    await waitFor(() => expect(graph.querySelector('.react-flow')).not.toBeNull())
    expect(within(graph).getAllByText('Comment on issue')).toHaveLength(3)

    await userEvent.click(screen.getByRole('tab', { name: 'List' }))
    expect(stepItem('Comment on issue', 'node_3')).toBeInTheDocument()
  })
})
