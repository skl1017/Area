import { QueryClient } from '@tanstack/react-query'
import { describe, expect, it } from 'vitest'
import { createSession } from '../session'
import { run, tokenPair } from '../test/fixtures'
import { fakeGateway, json, memoryStorage, problem } from '../test/http'
import { createRefresh } from './auth'
import { createApiClients } from './client'
import { ApiError } from './problem'
import {
  createSseParser,
  isRunFinished,
  pollUntilFinished,
  runInfiniteListQueryOptions,
  runKeys,
  runListQueryOptions,
  runQueryOptions,
  type SseEvent,
  StreamUnsupportedError,
  streamRunEvents,
} from './runs'
import type { Run } from './types'

const baseUrl = 'http://gateway.test'
const RUN_ID = run().id

async function setup(routes: Parameters<typeof fakeGateway>[0]) {
  const gateway = fakeGateway(routes)
  const session = createSession(
    memoryStorage().storage,
    createRefresh({ baseUrl, fetch: gateway.fetch }),
  )
  await session.saveTokens(tokenPair())
  return { ...gateway, api: createApiClients({ baseUrl, session, fetch: gateway.fetch }) }
}

function stream(chunks: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder()
  return new ReadableStream({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(encoder.encode(chunk))
      controller.close()
    },
  })
}

describe('runListQueryOptions', () => {
  it('lists the runs of a workflow, one page at a time', async () => {
    const { api, requests } = await setup({
      'GET /api/v1/runs': () => json({ items: [], nextCursor: null }),
    })
    const params = { workflowId: run().workflowId, limit: 20, cursor: 'abc' }

    const page = await new QueryClient().fetchQuery(runListQueryOptions(api, params))

    expect(page).toEqual({ items: [], nextCursor: null })
    expect(requests.map((r) => r.path)).toEqual([
      `/api/v1/runs?workflowId=${params.workflowId}&limit=20&cursor=abc`,
    ])
    expect(runKeys.list(params)).toEqual(['runs', 'list', params])
  })
})

describe('isRunFinished', () => {
  it('waits for a terminal status and for every step to settle', () => {
    const step = {
      nodeId: 'node_1',
      nodeType: 'github.comment_issue',
      attempt: 1,
      itemsIn: [],
      itemsOut: [],
      truncated: false,
      error: null,
      startedAt: null,
      finishedAt: null,
      durationMs: null,
    }

    expect(isRunFinished(run({ status: 'running' }))).toBe(false)
    expect(
      isRunFinished(run({ status: 'succeeded', steps: [{ ...step, status: 'running' }] })),
    ).toBe(false)
    expect(isRunFinished(run({ status: 'failed', steps: [{ ...step, status: 'skipped' }] }))).toBe(
      true,
    )
    expect(pollUntilFinished({ state: { data: undefined } })).toBe(1_000)
    expect(pollUntilFinished({ state: { data: run({ status: 'cancelled' }) } })).toBe(false)
  })
})

describe('runQueryOptions', () => {
  it('retries the 404 that follows a test, and nothing else', () => {
    const { retry } = runQueryOptions({} as never, RUN_ID)
    if (typeof retry !== 'function') throw new Error('retry must be a function')

    expect(retry(0, new ApiError(null, { status: 404 }))).toBe(true)
    expect(retry(6, new ApiError(null, { status: 404 }))).toBe(false)
    expect(retry(0, new ApiError(null, { status: 500 }))).toBe(false)
  })

  it('reads the run once it exists', async () => {
    let calls = 0
    const { api } = await setup({
      [`GET /api/v1/runs/${RUN_ID}`]: () =>
        ++calls === 1 ? problem(404, 'NOT_FOUND') : json(run()),
    })
    const queryClient = new QueryClient()

    const data = await queryClient.fetchQuery({ ...runQueryOptions(api, RUN_ID), retryDelay: 0 })

    expect(data.id).toBe(RUN_ID)
    expect(calls).toBe(2)
  })
})

describe('runInfiniteListQueryOptions', () => {
  it('reads the pages in order, following nextCursor until the last one', async () => {
    const { api, requests } = await setup({
      'GET /api/v1/runs': ({ url }) => {
        const cursor = new URL(url).searchParams.get('cursor')
        return json(
          cursor === null
            ? { items: [run({ id: 'a' })], nextCursor: 'c2' }
            : { items: [run({ id: 'b' })], nextCursor: null },
        )
      },
    })
    const queryClient = new QueryClient()

    const data = await queryClient.fetchInfiniteQuery({
      ...runInfiniteListQueryOptions(api, { workflowId: RUN_ID, limit: 1 }),
      pages: 3,
    })

    expect(data.pages.flatMap((page) => page.items.map((item) => item.id))).toEqual(['a', 'b'])
    expect(requests.map((r) => r.path)).toEqual([
      `/api/v1/runs?workflowId=${RUN_ID}&limit=1`,
      `/api/v1/runs?workflowId=${RUN_ID}&limit=1&cursor=c2`,
    ])
  })

  it('keys each filter apart', () => {
    const api = {} as never
    expect(runInfiniteListQueryOptions(api, { workflowId: 'w1' }).queryKey).not.toEqual(
      runInfiniteListQueryOptions(api, { workflowId: 'w2' }).queryKey,
    )
    // Under runKeys.lists(), so invalidating the lists refreshes it too, but
    // apart from the one-page list of the same filter.
    expect(runInfiniteListQueryOptions(api).queryKey.slice(0, 2)).toEqual(['runs', 'list'])
    expect(runInfiniteListQueryOptions(api).queryKey).not.toEqual(runListQueryOptions(api).queryKey)
  })
})

describe('createSseParser', () => {
  it('splits events across chunks and line endings, and skips comments', () => {
    const events: SseEvent[] = []
    const parser = createSseParser((event) => events.push(event))

    for (const chunk of [
      ': ping\r',
      '\nevent: run\r',
      '\ndata: {"a":',
      '1}\n',
      '\n',
      'data: x\ndata: y\n\n',
    ]) {
      parser.push(chunk)
    }
    parser.push('event: run\ndata: lost')
    parser.end()

    expect(events).toEqual([
      { event: 'run', data: '{"a":1}' },
      { event: 'message', data: 'x\ny' },
    ])
  })
})

describe('streamRunEvents', () => {
  it('hands over each run sent by the server, with the Bearer token', async () => {
    const running = run({ status: 'running' })
    const done = run({ status: 'succeeded' })
    const { api, requests } = await setup({
      [`GET /api/v1/runs/${RUN_ID}/events`]: () =>
        new Response(
          stream([
            `event: run\ndata: ${JSON.stringify(running)}\n\n: ping\n\n`,
            `event: run\ndata: ${JSON.stringify(done)}\n\n`,
          ]),
          { headers: { 'Content-Type': 'text/event-stream' } },
        ),
    })
    const runs: Run[] = []

    await streamRunEvents(api, { runId: RUN_ID, onRun: (r) => runs.push(r) })

    expect(runs.map((r) => r.status)).toEqual(['running', 'succeeded'])
    expect(requests[0]?.headers.get('Authorization')).toBe('Bearer access-1')
    expect(requests[0]?.headers.get('Accept')).toBe('text/event-stream')
  })

  it('throws the Problem of a refused stream', async () => {
    const { api } = await setup({
      [`GET /api/v1/runs/${RUN_ID}/events`]: () => problem(404, 'NOT_FOUND'),
    })

    await expect(streamRunEvents(api, { runId: RUN_ID, onRun: () => {} })).rejects.toMatchObject({
      status: 404,
    })
  })

  it('says so when the platform fetch cannot stream', async () => {
    const { api } = await setup({
      [`GET /api/v1/runs/${RUN_ID}/events`]: () => new Response(null, { status: 200 }),
    })

    await expect(streamRunEvents(api, { runId: RUN_ID, onRun: () => {} })).rejects.toBeInstanceOf(
      StreamUnsupportedError,
    )
  })
})
