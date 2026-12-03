// Typed API clients generated from the OpenAPI contract (doc/api/v0).
// Never write a request or a response type by hand: run `npm run generate`.
import createFetchClient from 'openapi-fetch'
import createQueryClient from 'openapi-react-query'
import type { paths as AuthPaths } from './generated/auth'
import type { paths as ConnectorPaths } from './generated/connector'
import type { paths as RunPaths } from './generated/run'
import type { paths as WorkflowPaths } from './generated/workflow'

// Every service sits behind the gateway. Empty means same origin: Vite proxies
// in development, nginx proxies in the container.
const options = {
  baseUrl: import.meta.env.VITE_API_URL ?? '',
  // Resolved at call time, so tests can stub the global fetch.
  fetch: (request: Request) => globalThis.fetch(request),
}

export const authApi = createQueryClient(createFetchClient<AuthPaths>(options))
export const connectorApi = createQueryClient(createFetchClient<ConnectorPaths>(options))
export const workflowApi = createQueryClient(createFetchClient<WorkflowPaths>(options))
export const runApi = createQueryClient(createFetchClient<RunPaths>(options))
