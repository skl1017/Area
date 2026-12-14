// Typed API clients generated from the OpenAPI contract (doc/api/v0), aimed at
// the server chosen by the user. Never write a request or a response type by
// hand: run `npm run generate`.
import createFetchClient, { type Middleware } from 'openapi-fetch'
import { getServerUrl } from '../session/server'
import { clearSession, getAccessToken } from '../session/tokens'
import type { paths as AuthPaths } from './generated/auth'
import type { paths as ConnectorPaths } from './generated/connector'
import type { paths as RunPaths } from './generated/run'
import type { paths as WorkflowPaths } from './generated/workflow'
import { fetchOptions } from './raw'

// Adds the access token when logged in. A 401 on an authenticated request
// means the session is no longer valid: it is cleared.
const bearer: Middleware = {
  async onRequest({ request }) {
    const token = await getAccessToken()
    if (token) request.headers.set('Authorization', `Bearer ${token}`)
    return request
  },
  async onResponse({ request, response }) {
    if (response.status === 401 && request.headers.has('Authorization')) await clearSession()
    return response
  },
}

function withBearer<Paths extends {}>(baseUrl: string) {
  const client = createFetchClient<Paths>({ baseUrl, ...fetchOptions })
  client.use(bearer)
  return client
}

function createClients(baseUrl: string) {
  return {
    auth: withBearer<AuthPaths>(baseUrl),
    connector: withBearer<ConnectorPaths>(baseUrl),
    run: withBearer<RunPaths>(baseUrl),
    workflow: withBearer<WorkflowPaths>(baseUrl),
  }
}

let cache: { baseUrl: string; clients: ReturnType<typeof createClients> } | null = null

// Clients for the current server; rebuilt when the user changes server.
export function api() {
  const baseUrl = getServerUrl()
  if (!baseUrl) throw new Error('No server address: the app must ask for one first')
  if (cache?.baseUrl !== baseUrl) cache = { baseUrl, clients: createClients(baseUrl) }
  return cache.clients
}
