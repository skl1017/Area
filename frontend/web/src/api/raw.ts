import createFetchClient from 'openapi-fetch'
import type { paths as AuthPaths } from '@area/shared/api/generated/auth'

// Every service sits behind the gateway. Empty means same origin: Vite proxies
// in development, nginx proxies in the container.
export const clientOptions = {
  baseUrl: import.meta.env.VITE_API_URL ?? '',
  // Resolved at call time, so tests can stub the global fetch.
  fetch: (request: Request) => globalThis.fetch(request),
}

// auth-service without the Bearer middleware: its public routes (login,
// refresh…) answer 401 for wrong credentials, which must not end the session.
// Also gives access to response headers (Retry-After).
export const rawAuthClient = createFetchClient<AuthPaths>(clientOptions)
