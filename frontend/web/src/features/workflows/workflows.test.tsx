import type { Catalog, WorkflowPage, WorkflowSummary } from '@area/shared/api/types'
import { fireEvent, screen, waitFor, within } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { toast } from 'sonner'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import i18n from '@/i18n'
import { resetSessionForTests, saveTokens } from '@/lib/session'
import { json, mockApi, problem, tokenPair } from '@/test/api'
import { renderApp } from '@/test/render'
import { setMobileViewport } from '@/test/viewport'

const ISSUES = '0193a6c4-0000-7000-8000-000000000001'
const DIGEST = '0193a6c4-0000-7000-8000-000000000002'
const RUN_ID = '0193a6c4-0000-7000-8000-0000000000ff'

function summary(fields: Partial<WorkflowSummary> = {}): WorkflowSummary {
  return {
    id: ISSUES,
    name: 'Issues to Discord',
    enabled: false,
    version: 3,
    status: 'ready',
    triggerType: 'github.issue_opened',
    updatedAt: '2026-12-10T12:00:00Z',
    ...fields,
  }
}

const CATALOG: Catalog = {
  schemaVersion: '1.0',
  catalogHash: 'h',
  services: [
    {
      id: 'github',
      nameKey: 'services.github.name',
      auth: { type: 'oauth2', scopes: [] },
      nodes: [
        {
          type: 'github.issue_opened',
          kind: 'trigger',
          version: 1,
          cardinality: 'one',
          nameKey: 'github.issue_opened.name',
          descriptionKey: 'github.issue_opened.description',
          inputs: [],
          outputs: [],
        },
      ],
    },
  ],
}

// A gateway whose list reflects `state.items`, so a write shows up on screen.
function mockWorkflows(
  items: WorkflowSummary[],
  routes: Parameters<typeof mockApi>[0] = {},
  nextCursor: string | null = null,
) {
  const state = { items }
  const requests = mockApi({
    'GET /api/v1/workflows': () => json({ items: state.items, nextCursor } satisfies WorkflowPage),
    'GET /api/v1/catalog': () => json(CATALOG),
    'GET /api/v1/catalog/i18n/en': () => json({ 'github.issue_opened.name': 'Issue opened' }),
    'GET /api/v1/catalog/i18n/fr': () => json({ 'github.issue_opened.name': 'Issue ouverte' }),
    ...routes,
  })
  return { state, requests }
}

beforeEach(async () => {
  resetSessionForTests()
  saveTokens(tokenPair())
  await i18n.changeLanguage('en')
})

// Sonner keeps its toasts outside React: they would show up in the next test.
afterEach(() => {
  toast.dismiss()
})

describe('workflows list', () => {
  it('shows each workflow with its trigger label, state, version and date', async () => {
    const failedNow = new Date().toISOString()
    mockWorkflows(
      [
        summary({ enabled: true }),
        summary({ id: DIGEST, name: 'Digest', status: 'needs_update', triggerType: 'core.gone' }),
      ],
      {
        'GET /api/v1/runs': (request) => {
          const workflowId = new URL(request.url).searchParams.get('workflowId')
          const items =
            workflowId === ISSUES
              ? [
                  {
                    id: '0193a6c4-0000-7000-8000-0000000000aa',
                    workflowId: ISSUES,
                    workflowVersion: 3,
                    mode: 'live',
                    status: 'failed',
                    triggerEventKey: '1:opened',
                    createdAt: failedNow,
                    startedAt: failedNow,
                    finishedAt: failedNow,
                    durationMs: 800,
                  },
                ]
              : []
          return json({ items, nextCursor: null })
        },
      },
    )
    await renderApp('/workflows')

    const table = await screen.findByRole('table', { name: 'Workflows' })
    const [, issues, digest] = within(table).getAllByRole('row')
    if (!issues || !digest) throw new Error('expected two workflow rows')

    expect(await within(issues).findByText('Issue opened')).toBeInTheDocument()
    expect(within(issues).getByRole('switch', { name: 'Enable Issues to Discord' })).toBeChecked()
    // The last 14 days of runs, read as one sentence, and the last run.
    expect(
      await within(issues).findByRole('img', { name: '1 run over the last 14 days, 1 failed' }),
    ).toBeInTheDocument()
    expect(within(issues).getByRole('link', { name: /Failed/ })).toHaveAttribute(
      'href',
      '/runs/0193a6c4-0000-7000-8000-0000000000aa',
    )
    expect(await within(digest).findByText('Never ran')).toBeInTheDocument()
    expect(within(issues).queryByText('Needs update')).not.toBeInTheDocument()
    expect(within(issues).getByRole('link', { name: 'Edit Issues to Discord' })).toHaveAttribute(
      'href',
      `/workflows/${ISSUES}`,
    )
    expect(within(issues).getByRole('link', { name: 'Runs of Issues to Discord' })).toHaveAttribute(
      'href',
      `/runs?workflowId=${ISSUES}`,
    )

    // A type the catalog does not know is shown as is.
    expect(within(digest).getByText('core.gone')).toBeInTheDocument()
    expect(within(digest).getByText('Needs update')).toBeInTheDocument()
    expect(within(digest).getByRole('switch')).not.toBeChecked()

    expect(screen.getByRole('link', { name: 'New workflow' })).toHaveAttribute(
      'href',
      '/workflows/new',
    )
  })

  it('translates the page, the trigger and the date into French', async () => {
    await i18n.changeLanguage('fr')
    mockWorkflows([summary()])
    await renderApp('/workflows')

    expect(await screen.findByText('Issue ouverte')).toBeInTheDocument()
    expect(screen.getByRole('columnheader', { name: 'Dernière exécution' })).toBeInTheDocument()
    expect(screen.getByRole('switch', { name: 'Activer Issues to Discord' })).not.toBeChecked()
  })

  it('keeps the trigger type when the catalog cannot be loaded', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    mockWorkflows([summary()], {
      'GET /api/v1/catalog': () => problem(503, 'CATALOG_UNAVAILABLE'),
    })
    await renderApp('/workflows')

    expect(await screen.findByText('github.issue_opened')).toBeInTheDocument()
    expect(log).toHaveBeenCalledWith('Failed to load the node names', expect.anything())
    log.mockRestore()
  })

  it('invites a user without workflows to create one', async () => {
    mockWorkflows([])
    await renderApp('/workflows')

    expect(await screen.findByText('No workflow yet')).toBeInTheDocument()
    expect(screen.getByRole('link', { name: 'Create your first workflow' })).toHaveAttribute(
      'href',
      '/workflows/new',
    )
  })

  it('pages with the cursor kept in the URL', async () => {
    let answerSecondPage = () => {}
    const secondPageAsked = new Promise<void>((resolve) => {
      answerSecondPage = resolve
    })
    mockWorkflows([], {
      'GET /api/v1/workflows': async (request) => {
        const cursor = new URL(request.url).searchParams.get('cursor')
        if (cursor) await secondPageAsked
        return json({
          items: [summary({ name: cursor ? 'Second page' : 'First page' })],
          nextCursor: cursor ? null : 'abc',
        } satisfies WorkflowPage)
      },
    })
    const { router } = await renderApp('/workflows')

    await userEvent.click(await screen.findByRole('button', { name: 'Next page' }))
    // The previous page stays while the next one loads: no skeleton.
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Previous page' })).toBeDisabled(),
    )
    expect(screen.getByText('First page')).toBeInTheDocument()

    answerSecondPage()
    expect(await screen.findByText('Second page')).toBeInTheDocument()
    expect(router.state.location.search).toMatchObject({ cursor: 'abc' })
    expect(screen.getByRole('button', { name: 'Next page' })).toBeDisabled()

    await userEvent.click(screen.getByRole('button', { name: 'Previous page' }))
    expect(await screen.findByText('First page')).toBeInTheDocument()
    expect(router.state.location.search).not.toHaveProperty('cursor', 'abc')
  })

  it('shows one card per workflow on a narrow screen', async () => {
    setMobileViewport()
    mockWorkflows([summary()])
    await renderApp('/workflows')

    const list = await screen.findByRole('list', { name: 'Workflows' })
    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    expect(within(list).getByText('Issues to Discord')).toBeInTheDocument()
    expect(await within(list).findByText('Issue opened')).toBeInTheDocument()
    expect(within(list).getByText('Version 3')).toBeInTheDocument()
    expect(within(list).getByRole('button', { name: 'Test Issues to Discord' })).toHaveTextContent(
      'Test',
    )
  })
})

describe('workflow actions', () => {
  it('enables a workflow and shows its new state', async () => {
    const { state, requests } = mockWorkflows([summary()], {
      [`POST /api/v1/workflows/${ISSUES}/enable`]: () => {
        state.items = [summary({ enabled: true })]
        return json(summary({ enabled: true }))
      },
    })
    await renderApp('/workflows')

    const toggle = await screen.findByRole('switch', { name: 'Enable Issues to Discord' })
    await userEvent.click(toggle)

    await waitFor(() => expect(toggle).toBeChecked())
    expect(await screen.findByText('“Issues to Discord” is enabled.')).toBeInTheDocument()
    expect(requests.some((r) => r.path.endsWith('/enable'))).toBe(true)
  })

  it('disables an enabled workflow', async () => {
    const { state } = mockWorkflows([summary({ enabled: true })], {
      [`POST /api/v1/workflows/${ISSUES}/disable`]: () => {
        state.items = [summary()]
        return json(summary())
      },
    })
    await renderApp('/workflows')

    const toggle = await screen.findByRole('switch', { name: 'Enable Issues to Discord' })
    await userEvent.click(toggle)

    await waitFor(() => expect(toggle).not.toBeChecked())
    expect(await screen.findByText('“Issues to Discord” is disabled.')).toBeInTheDocument()
  })

  it('explains a workflow to save again before enabling it, and leads to the editor', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { state } = mockWorkflows([summary()], {
      [`POST /api/v1/workflows/${ISSUES}/enable`]: () => {
        state.items = [summary({ status: 'needs_update' })]
        return problem(409, 'WORKFLOW_NEEDS_UPDATE')
      },
    })
    const { router } = await renderApp('/workflows')

    const toggle = await screen.findByRole('switch', { name: 'Enable Issues to Discord' })
    await userEvent.click(toggle)

    expect(await screen.findByText(/Save the workflow again/)).toBeInTheDocument()
    expect(await screen.findByText('Needs update')).toBeInTheDocument()
    expect(toggle).not.toBeChecked()

    // Not userEvent: Sonner captures the pointer on press, which jsdom lacks.
    fireEvent.click(screen.getByRole('button', { name: 'Open editor' }))
    await waitFor(() => expect(router.state.location.pathname).toBe(`/workflows/${ISSUES}`))
    log.mockRestore()
  })

  it('queues a test run and gives its id', async () => {
    const { requests } = mockWorkflows([summary()], {
      [`POST /api/v1/workflows/${ISSUES}/test`]: () =>
        json({ runId: RUN_ID, workflowId: ISSUES, version: 3 }, 202),
    })
    await renderApp('/workflows')

    await userEvent.click(await screen.findByRole('button', { name: 'Test Issues to Discord' }))

    expect(await screen.findByText(`Run ID: ${RUN_ID}`)).toBeInTheDocument()
    expect(requests.find((r) => r.path.endsWith('/test'))?.body).toEqual({})
  })

  it('downloads the template file as the server wrote it', async () => {
    const file = '{\n  "format": "area.workflow-template"\n}'
    let saved: Blob | undefined
    let fileName = ''
    vi.spyOn(URL, 'createObjectURL').mockImplementation((blob) => {
      saved = blob as Blob
      return 'blob:template'
    })
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement,
    ) {
      fileName = this.download
    })
    mockWorkflows([summary()], {
      [`GET /api/v1/workflows/${ISSUES}/export`]: () =>
        new Response(file, { headers: { 'Content-Type': 'application/json' } }),
    })
    await renderApp('/workflows')

    await userEvent.click(await screen.findByRole('button', { name: 'Export Issues to Discord' }))

    expect(await screen.findByText('“Issues to Discord” is exported.')).toBeInTheDocument()
    expect(click).toHaveBeenCalledOnce()
    expect(fileName).toBe('issues-to-discord.area.json')
    expect(await saved?.text()).toBe(file)
    await waitFor(() => expect(revoke).toHaveBeenCalledWith('blob:template'))
    vi.restoreAllMocks()
  })

  it('downloads nothing when the workflow must be saved again first', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click')
    mockWorkflows([summary({ status: 'needs_update' })], {
      [`GET /api/v1/workflows/${ISSUES}/export`]: () => problem(409, 'WORKFLOW_NEEDS_UPDATE'),
    })
    await renderApp('/workflows')

    await userEvent.click(await screen.findByRole('button', { name: 'Export Issues to Discord' }))

    expect(await screen.findByText(/Save the workflow again/)).toBeInTheDocument()
    expect(click).not.toHaveBeenCalled()
    click.mockRestore()
    log.mockRestore()
  })

  const TEMPLATE = JSON.stringify({ trigger: { type: 'github.create_issue' }, nodes: [] })
  const ACCOUNT = '0193a6c4-0000-7000-8000-00000000000c'

  function importCatalog(): Catalog {
    const catalog = structuredClone(CATALOG)
    const [github] = catalog.services
    const [node] = github?.nodes ?? []
    if (node) {
      node.type = 'github.create_issue'
      node.requires = { connection: 'github', scopes: [] }
    }
    return catalog
  }

  async function chooseTemplate() {
    await renderApp('/workflows')
    await userEvent.click(await screen.findByRole('button', { name: 'Import' }))
    await userEvent.upload(
      await screen.findByLabelText('Template file'),
      new File([TEMPLATE], 'issues.area.json', { type: 'application/json' }),
    )
  }

  it('imports a file unchanged with the importer account, and shows a refusal', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    let sent = ''
    let query = ''
    mockWorkflows([summary()], {
      'GET /api/v1/catalog': () => json(importCatalog()),
      'GET /api/v1/connections': () =>
        json({
          items: [
            {
              id: ACCOUNT,
              service: 'github',
              accountLabel: 'octocat',
              status: 'active',
              scopes: [],
              createdAt: '2026-12-10T12:00:00Z',
            },
          ],
        }),
      'POST /api/v1/workflows/import': async (request) => {
        sent = await request.text()
        query = decodeURIComponent(new URL(request.url).search)
        return problem(422, 'TEMPLATE_SIGNATURE_INVALID')
      },
    })
    await chooseTemplate()

    expect(await screen.findByLabelText('github account')).toHaveValue(ACCOUNT)
    await userEvent.click(screen.getByRole('button', { name: 'Import workflow' }))

    expect(await screen.findByText(/This file was modified/)).toBeInTheDocument()
    expect(sent).toBe(TEMPLATE)
    expect(query).toBe(`?connections[github]=${ACCOUNT}`)
    log.mockRestore()
  })

  it('names the missing account and does not import', async () => {
    mockWorkflows([summary()], {
      'GET /api/v1/catalog': () => json(importCatalog()),
      'GET /api/v1/connections': () => json({ items: [] }),
    })
    await chooseTemplate()

    expect(await screen.findByText(/No usable github account/)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Import workflow' })).toBeDisabled()
  })

  it('deletes a workflow only once confirmed', async () => {
    const { state, requests } = mockWorkflows([summary()], {
      [`DELETE /api/v1/workflows/${ISSUES}`]: () => {
        state.items = []
        return new Response(null, { status: 204 })
      },
    })
    await renderApp('/workflows')
    const remove = await screen.findByRole('button', { name: 'Delete Issues to Discord' })

    await userEvent.click(remove)
    await userEvent.click(
      within(screen.getByRole('alertdialog')).getByRole('button', { name: 'Cancel' }),
    )
    expect(requests.some((r) => r.method === 'DELETE')).toBe(false)
    await waitFor(() => expect(remove).toHaveFocus())

    await userEvent.click(remove)
    const dialog = screen.getByRole('alertdialog', { name: 'Delete this workflow?' })
    expect(dialog).toHaveTextContent('“Issues to Discord” will be deleted.')
    await userEvent.click(within(dialog).getByRole('button', { name: 'Delete' }))

    expect(await screen.findByText('No workflow yet')).toBeInTheDocument()
    expect(screen.getByText('Workflow deleted.')).toBeInTheDocument()
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument())
    // The row and its button are gone: the focus goes to the page title.
    await waitFor(() =>
      expect(screen.getByRole('heading', { name: 'Workflows', level: 1 })).toHaveFocus(),
    )
  })
})
