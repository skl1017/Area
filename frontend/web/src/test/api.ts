import { vi } from 'vitest'
import type { components } from '@area/shared/api/generated/auth'

// Fake gateway for tests: answers with bodies typed by the generated
// contract, and records every request. Unknown routes answer 404.

type Problem = components['schemas']['Problem']
type Handler = (request: Request) => Response | Promise<Response>

export function json(body: unknown, status = 200, headers: Record<string, string> = {}): Response {
  return Response.json(body, { status, headers })
}

export function problem(
  status: number,
  code: string,
  extra: Partial<Problem> = {},
  headers: Record<string, string> = {},
): Response {
  const body: Problem = {
    type: `/problems/${code.toLowerCase().replaceAll('_', '-')}`,
    title: code,
    status,
    code,
    ...extra,
  }
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/problem+json', ...headers },
  })
}

export function tokenPair(n = 1): components['schemas']['TokenPair'] {
  return {
    accessToken: `access-${n}`,
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshToken: `refresh-${n}`,
    refreshExpiresIn: 2592000,
  }
}

export type Recorded = { method: string; path: string; body: unknown; headers: Headers }

export function mockApi(routes: Record<string, Handler>) {
  const requests: Recorded[] = []
  const fetch = vi.fn(async (request: Request) => {
    const path = new URL(request.url).pathname
    const text = await request.clone().text()
    requests.push({
      method: request.method,
      path,
      body: text ? JSON.parse(text) : undefined,
      headers: request.headers,
    })
    const handler = routes[`${request.method} ${path}`]
    return handler ? handler(request) : new Response(null, { status: 404 })
  })
  vi.stubGlobal('fetch', fetch)
  return requests
}
