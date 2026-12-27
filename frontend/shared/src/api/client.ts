// Typed API clients generated from the OpenAPI contract (doc/api/v0).
// Never write a request or a response type by hand: run `npm run generate`.
import createClient, { type Client, type Middleware } from 'openapi-fetch'
import type { Session } from '../session'
import type { paths as AuthPaths } from './generated/auth'
import type { paths as ConnectorPaths } from './generated/connector'
import type { paths as HookPaths } from './generated/hook'
import type { paths as RunPaths } from './generated/run'
import type { paths as WorkflowPaths } from './generated/workflow'

export type FetchLike = (request: Request) => Promise<Response>

export type ClientOptions = {
  // Gateway origin, e.g. `http://localhost`. Empty: same origin (web).
  baseUrl: string
  // Defaults to the global fetch, looked up at call time so tests can stub it.
  // React Native passes `expo/fetch` to read the run event stream.
  fetch?: FetchLike
}

export type AuthClient = Client<AuthPaths>
export type ConnectorClient = Client<ConnectorPaths>
export type WorkflowClient = Client<WorkflowPaths>
export type RunClient = Client<RunPaths>
export type HookClient = Client<HookPaths>

export type ApiClients = {
  readonly baseUrl: string
  readonly session: Session
  // auth-service public routes (login, refresh…), without the Bearer
  // middleware: they answer 401 for wrong credentials, which must not end
  // the session.
  readonly auth: AuthClient
  // auth-service routes that need the access token (`/api/v1/auth/me`).
  readonly account: AuthClient
  readonly connector: ConnectorClient
  readonly workflow: WorkflowClient
  readonly run: RunClient
  readonly hook: HookClient
}

const globalFetch: FetchLike = (request) => globalThis.fetch(request)

function fetchOptions({ baseUrl, fetch = globalFetch }: ClientOptions) {
  return { baseUrl, fetch }
}

export function createAuthClient(options: ClientOptions): AuthClient {
  return createClient<AuthPaths>(fetchOptions(options))
}

// Adds the access token when logged in. A 401 on an authenticated request
// means the session is no longer valid: it is cleared, and protected screens
// send the user back to the login page.
export function bearerMiddleware(session: Session): Middleware {
  return {
    async onRequest({ request }) {
      const token = await session.getAccessToken()
      if (token) request.headers.set('Authorization', `Bearer ${token}`)
      return request
    },
    async onResponse({ request, response }) {
      if (response.status === 401 && request.headers.has('Authorization')) {
        await session.clear()
      }
      // Returns nothing on purpose: openapi-fetch rejects any returned value that is not
      // `instanceof` its own Response, which a React Native fetch response never is.
    },
  }
}

export function createApiClients({
  session,
  ...options
}: ClientOptions & { session: Session }): ApiClients {
  const bearer = bearerMiddleware(session)
  function withBearer<Paths extends {}>(): Client<Paths> {
    const client = createClient<Paths>(fetchOptions(options))
    client.use(bearer)
    return client
  }
  return {
    baseUrl: options.baseUrl,
    session,
    auth: createAuthClient(options),
    account: withBearer<AuthPaths>(),
    connector: withBearer<ConnectorPaths>(),
    workflow: withBearer<WorkflowPaths>(),
    run: withBearer<RunPaths>(),
    hook: withBearer<HookPaths>(),
  }
}
