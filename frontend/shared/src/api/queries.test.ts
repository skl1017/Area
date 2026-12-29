import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { createSession } from '../session'
import { catalog, tokenPair } from '../test/fixtures'
import { fakeGateway, json, memoryStorage } from '../test/http'
import { createRefresh, meQueryOptions } from './auth'
import {
  catalogKeys,
  catalogQueryOptions,
  catalogTranslationsQueryOptions,
  connectableServices,
  indexCatalog,
  supportedServices,
  thirdPartyServices,
} from './catalog'
import { createApiClients } from './client'
import {
  authorizeConnection,
  connectionKeys,
  connectionsQueryOptions,
  deleteConnection,
} from './connections'
import {
  createWorkflow,
  deleteWorkflow,
  disableWorkflow,
  enableWorkflow,
  testWorkflow,
  updateWorkflow,
  workflowKeys,
  workflowListQueryOptions,
  workflowQueryOptions,
} from './workflows'

const baseUrl = 'http://gateway.test'
const ID = '0193a6c4-0000-7000-8000-00000000000a'
const input = {
  name: 'w',
  trigger: { type: 'github.issue_opened', config: {} },
  nodes: [],
  edges: [],
}

async function setup(routes: Parameters<typeof fakeGateway>[0]) {
  const gateway = fakeGateway(routes)
  const session = createSession(
    memoryStorage().storage,
    createRefresh({ baseUrl, fetch: gateway.fetch }),
  )
  await session.saveTokens(tokenPair())
  const api = createApiClients({ baseUrl, session, fetch: gateway.fetch })
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return { ...gateway, api, queryClient }
}

describe('query keys', () => {
  it('are hierarchical, so a prefix invalidates every query below it', () => {
    expect(workflowKeys.list({ cursor: 'c' })).toEqual(['workflows', 'list', { cursor: 'c' }])
    expect(workflowKeys.detail(ID)).toEqual(['workflows', 'detail', ID])
    expect(catalogKeys.translations('fr')).toEqual(['catalog', 'i18n', 'fr'])
    expect(connectionKeys.list()).toEqual(['connections', 'list'])
  })
})

describe('queries', () => {
  it('fetch each resource from its route', async () => {
    const { api, queryClient, requests } = await setup({
      'GET /api/v1/auth/me': () => json({ id: ID }),
      'GET /api/v1/catalog': () => json(catalog),
      'GET /api/v1/catalog/i18n/fr': () => json({ 'services.github.name': 'GitHub' }),
      'GET /api/v1/connections': () => json({ items: [] }),
      'GET /api/v1/workflows': () => json({ items: [], nextCursor: null }),
      [`GET /api/v1/workflows/${ID}`]: () => json({ id: ID }),
    })

    await queryClient.fetchQuery(meQueryOptions(api))
    await queryClient.fetchQuery(catalogQueryOptions(api))
    const labels = await queryClient.fetchQuery(catalogTranslationsQueryOptions(api, 'fr'))
    await queryClient.fetchQuery(connectionsQueryOptions(api))
    await queryClient.fetchQuery(workflowListQueryOptions(api, { limit: 10, cursor: 'abc' }))
    await queryClient.fetchQuery(workflowQueryOptions(api, ID))

    expect(labels).toEqual({ 'services.github.name': 'GitHub' })
    expect(requests.map((r) => r.path)).toEqual([
      '/api/v1/auth/me',
      '/api/v1/catalog',
      '/api/v1/catalog/i18n/fr',
      '/api/v1/connections',
      '/api/v1/workflows?limit=10&cursor=abc',
      `/api/v1/workflows/${ID}`,
    ])
    expect(requests.every((r) => r.headers.get('Authorization') === 'Bearer access-1')).toBe(true)
  })
})

describe('mutations', () => {
  it('call each write route of the workflow and connector contracts', async () => {
    const { api, requests } = await setup({
      'POST /api/v1/workflows': () => json({ id: ID }, 201),
      [`PUT /api/v1/workflows/${ID}`]: () => json({ id: ID }),
      [`DELETE /api/v1/workflows/${ID}`]: () => new Response(null, { status: 204 }),
      [`POST /api/v1/workflows/${ID}/enable`]: () => json({ id: ID }),
      [`POST /api/v1/workflows/${ID}/disable`]: () => json({ id: ID }),
      [`POST /api/v1/workflows/${ID}/test`]: () =>
        json({ runId: 'r', workflowId: ID, version: 1 }, 202),
      'POST /api/v1/connections/github/authorize': () =>
        json({ authorizationUrl: 'https://github.com/login/oauth/authorize?x' }),
      [`DELETE /api/v1/connections/${ID}`]: () => new Response(null, { status: 204 }),
    })

    await createWorkflow(api, input)
    await updateWorkflow(api, { workflowId: ID, input })
    await deleteWorkflow(api, ID)
    await enableWorkflow(api, ID)
    await disableWorkflow(api, ID)
    const test = await testWorkflow(api, { workflowId: ID, triggerData: { title: 'x' } })
    const url = await authorizeConnection(api, {
      service: 'github',
      redirectUri: 'area://connections/callback',
    })
    await deleteConnection(api, ID)

    expect(test.runId).toBe('r')
    expect(url).toBe('https://github.com/login/oauth/authorize?x')
    expect(requests.map((r) => `${r.method} ${r.path}`)).toEqual([
      'POST /api/v1/workflows',
      `PUT /api/v1/workflows/${ID}`,
      `DELETE /api/v1/workflows/${ID}`,
      `POST /api/v1/workflows/${ID}/enable`,
      `POST /api/v1/workflows/${ID}/disable`,
      `POST /api/v1/workflows/${ID}/test`,
      'POST /api/v1/connections/github/authorize',
      `DELETE /api/v1/connections/${ID}`,
    ])
    expect(requests[5]?.body).toEqual({ triggerData: { title: 'x' } })
    expect(requests[6]?.body).toEqual({ redirectUri: 'area://connections/callback' })
  })
})

describe('catalog helpers', () => {
  it('ignore a service whose auth type this client does not know', () => {
    expect(supportedServices(catalog).map((s) => s.id)).toEqual(['core', 'github'])
    expect(connectableServices(catalog).map((s) => s.id)).toEqual(['github'])
    expect(indexCatalog(catalog).get('github.comment_issue')?.service.id).toBe('github')
  })

  it('keeps only third-party services of a known auth type', () => {
    expect(thirdPartyServices(catalog).map((s) => s.id)).toEqual(['github'])
    expect(indexCatalog(catalog).get('core.condition')?.service.id).toBe('core')
  })
})
