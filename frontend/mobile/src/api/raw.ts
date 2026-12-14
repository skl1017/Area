import createFetchClient from 'openapi-fetch'
import type { paths as AuthPaths } from './generated/auth'
import type { paths as WorkflowPaths } from './generated/workflow'

// Resolved at call time, so tests can stub the global fetch.
export const fetchOptions = { fetch: (request: Request) => globalThis.fetch(request) }

// auth-service without the Bearer middleware: its public routes (login,
// refresh…) answer 401 for wrong credentials, which must not end the session.
export function rawAuthClient(baseUrl: string) {
  return createFetchClient<AuthPaths>({ baseUrl, ...fetchOptions })
}

// Public catalog of a server: used to check an address before saving it.
export function rawWorkflowClient(baseUrl: string) {
  return createFetchClient<WorkflowPaths>({ baseUrl, ...fetchOptions })
}
