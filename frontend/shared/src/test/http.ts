// Fake gateway for tests: records every request and answers from a route
// table (`METHOD /path`). Unknown routes answer 404.
import type { Problem } from '../api/problem'
import type { SessionStorage } from '../session'

type Handler = (request: Request) => Response | Promise<Response>

export type Recorded = { method: string; path: string; body: unknown; headers: Headers }

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers })
}

export function problem(status: number, code: string, extra: Partial<Problem> = {}): Response {
  const body: Problem = { type: `/problems/${code}`, title: code, status, code, ...extra }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/problem+json' },
  })
}

export function fakeGateway(routes: Record<string, Handler>) {
  const requests: Recorded[] = []
  async function fetch(request: Request): Promise<Response> {
    const url = new URL(request.url)
    const text = await request.clone().text()
    requests.push({
      method: request.method,
      path: url.pathname + url.search,
      body: text ? JSON.parse(text) : undefined,
      headers: request.headers,
    })
    const handler = routes[`${request.method} ${url.pathname}`]
    return handler ? handler(request) : new Response(null, { status: 404 })
  }
  return { fetch, requests }
}

// localStorage-like (synchronous) or expo-secure-store-like (asynchronous).
export function memoryStorage(
  initial: Record<string, string> = {},
  { async = false }: { async?: boolean } = {},
) {
  const values = new Map(Object.entries(initial))
  const answer = <T>(value: T) => (async ? Promise.resolve(value) : value)
  const storage: SessionStorage = {
    getItem: (key) => answer(values.get(key) ?? null),
    setItem: (key, value) => answer(void values.set(key, value)),
    removeItem: (key) => answer(void values.delete(key)),
  }
  return { storage, values }
}
