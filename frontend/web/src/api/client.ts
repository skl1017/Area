// Typed API clients generated from the OpenAPI contract (doc/api/v0).
// Never write a request or a response type by hand: run `npm run generate`.
import createFetchClient, { type Middleware } from 'openapi-fetch'
import createQueryClient from 'openapi-react-query'
import { clearSession, getAccessToken } from '../auth/session'
import type { paths as ConnectorPaths } from '@area/shared/api/generated/connector'
import type { paths as RunPaths } from '@area/shared/api/generated/run'
import type { paths as WorkflowPaths } from '@area/shared/api/generated/workflow'
import { clientOptions, rawAuthClient } from './raw'

// Adds the access token when logged in. A 401 on an authenticated request
// means the session is no longer valid: it is cleared, and protected pages
// send the user back to the login page.
const bearer: Middleware = {
  async onRequest({ request }) {
    const token = await getAccessToken()
    if (token) request.headers.set('Authorization', `Bearer ${token}`)
    return request
  },
  onResponse({ request, response }) {
    if (response.status === 401 && request.headers.has('Authorization')) clearSession()
    return response
  },
}

function withBearer<Paths extends {}>() {
  const client = createFetchClient<Paths>(clientOptions)
  client.use(bearer)
  return client
}

// Plain fetch clients, for calls outside TanStack Query.
export const connectorClient = withBearer<ConnectorPaths>()
export const workflowClient = withBearer<WorkflowPaths>()
export const runClient = withBearer<RunPaths>()

export const authApi = createQueryClient(rawAuthClient)
export const connectorApi = createQueryClient(connectorClient)
export const workflowApi = createQueryClient(workflowClient)
export const runApi = createQueryClient(runClient)
