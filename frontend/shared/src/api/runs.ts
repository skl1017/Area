// Calls to run-service: the run history and the live tracking of a run.
import { infiniteQueryOptions, queryOptions } from '@tanstack/react-query'
import type { ApiClients } from './client'
import { ApiError, send } from './problem'
import type { Run, RunStatus } from './types'

export type RunListParams = { workflowId?: string; limit?: number; cursor?: string }

export const runKeys = {
  all: ['runs'] as const,
  lists: () => [...runKeys.all, 'list'] as const,
  list: (params: RunListParams) => [...runKeys.lists(), params] as const,
  // Paginated lists keep their own key: a cache entry holds either one page or
  // all pages read so far, never both. Under lists(), so one invalidation
  // refreshes both.
  infiniteList: (params: RunListParams) => [...runKeys.lists(), 'infinite', params] as const,
  details: () => [...runKeys.all, 'detail'] as const,
  detail: (runId: string) => [...runKeys.details(), runId] as const,
}

const TERMINAL: readonly RunStatus[] = ['succeeded', 'failed', 'cancelled']

export function isRunTerminal(status: RunStatus): boolean {
  return TERMINAL.includes(status)
}

// The final state: a step event may still arrive after the run became
// terminal, so every step must be settled too.
export function isRunFinished(run: Run): boolean {
  return (
    isRunTerminal(run.status) &&
    run.steps.every((step) => step.status !== 'pending' && step.status !== 'running')
  )
}

export function runListQueryOptions(api: ApiClients, params: RunListParams = {}) {
  return queryOptions({
    queryKey: runKeys.list(params),
    queryFn: ({ signal }) =>
      send(() => api.run.GET('/api/v1/runs', { params: { query: params }, signal })),
  })
}

// Run history, newest first, one page at a time: `fetchNextPage` follows
// `nextCursor` (`cursor` is the page to start from). The same run can show
// again on a later page (a late run.queued), so deduplicate on `id` when
// displaying.
export function runInfiniteListQueryOptions(api: ApiClients, params: RunListParams = {}) {
  return infiniteQueryOptions({
    queryKey: runKeys.infiniteList(params),
    queryFn: ({ pageParam, signal }) =>
      send(() =>
        api.run.GET('/api/v1/runs', {
          params: {
            query: { workflowId: params.workflowId, limit: params.limit, cursor: pageParam },
          },
          signal,
        }),
      ),
    initialPageParam: params.cursor,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
  })
}

// Right after `POST /workflows/{id}/test`, the run answers 404 for a short
// time: the query retries those with a backoff, and nothing else.
const NOT_YET_MAX_RETRIES = 6

export function runQueryOptions(api: ApiClients, runId: string) {
  return queryOptions({
    queryKey: runKeys.detail(runId),
    queryFn: ({ signal }) =>
      send(() => api.run.GET('/api/v1/runs/{runId}', { params: { path: { runId } }, signal })),
    retry: (failureCount, error) =>
      error instanceof ApiError && error.status === 404 && failureCount < NOT_YET_MAX_RETRIES,
    retryDelay: (attempt) => Math.min(500 * 2 ** attempt, 5_000),
  })
}

export const RUN_POLL_INTERVAL_MS = 1_000

// `refetchInterval` that polls a run until it is finished, for a client that
// cannot read the event stream: `{ ...runQueryOptions(api, id), refetchInterval: pollUntilFinished }`.
export function pollUntilFinished(query: { state: { data: Run | undefined } }): number | false {
  const run = query.state.data
  return run && isRunFinished(run) ? false : RUN_POLL_INTERVAL_MS
}

// ---------- Live tracking (Server-Sent Events) ----------

export type SseEvent = { event: string; data: string }

// Incremental parser of a `text/event-stream` (WHATWG HTML §9.2): feed it
// decoded text in chunks of any size, it calls `onEvent` for each event.
// Comments (`: ping`), `id` and `retry` are ignored.
export function createSseParser(onEvent: (event: SseEvent) => void) {
  let buffer = ''
  let eventType = ''
  let data: string[] = []

  function dispatch(): void {
    if (data.length > 0) onEvent({ event: eventType || 'message', data: data.join('\n') })
    eventType = ''
    data = []
  }

  function line(text: string): void {
    if (text === '') {
      dispatch()
      return
    }
    if (text.startsWith(':')) return
    const colon = text.indexOf(':')
    const field = colon < 0 ? text : text.slice(0, colon)
    let value = colon < 0 ? '' : text.slice(colon + 1)
    if (value.startsWith(' ')) value = value.slice(1)
    if (field === 'event') eventType = value
    else if (field === 'data') data.push(value)
  }

  return {
    push(chunk: string): void {
      buffer += chunk
      // A trailing \r may be the first half of \r\n: keep it for the next chunk.
      const end = buffer.endsWith('\r') ? buffer.length - 1 : buffer.length
      const lines = buffer.slice(0, end).split(/\r\n|\r|\n/)
      buffer = (lines.pop() ?? '') + buffer.slice(end)
      for (const text of lines) line(text)
    },
    // The stream ended: an event without its final blank line is dropped.
    end(): void {
      buffer = ''
      eventType = ''
      data = []
    },
  }
}

function isRun(value: unknown): value is Run {
  return (
    typeof value === 'object' &&
    value !== null &&
    'id' in value &&
    typeof value.id === 'string' &&
    'status' in value &&
    typeof value.status === 'string' &&
    'steps' in value &&
    Array.isArray(value.steps)
  )
}

export class StreamUnsupportedError extends Error {
  constructor() {
    super('This fetch cannot stream a response body')
    this.name = 'StreamUnsupportedError'
  }
}

export type StreamRunEvents = {
  runId: string
  // Receives the whole run, at once and then each time it changes.
  onRun: (run: Run) => void
  signal?: AbortSignal
}

// Follows a run live with `GET /api/v1/runs/{runId}/events`, through fetch so
// the Bearer token stays in a header (EventSource cannot send it). Resolves
// when the server ends the stream, once the run is finished; `getRun` then
// gives the final state. Needs a fetch whose response body is a stream: the
// browser's, or `expo/fetch` given to createApiClients on React Native.
export async function streamRunEvents(
  api: ApiClients,
  { runId, onRun, signal }: StreamRunEvents,
): Promise<void> {
  const body = await send(() =>
    api.run.GET('/api/v1/runs/{runId}/events', {
      params: { path: { runId } },
      headers: { Accept: 'text/event-stream' },
      parseAs: 'stream',
      signal,
    }),
  )
  if (!body) throw new StreamUnsupportedError()

  const parser = createSseParser(({ event, data }) => {
    if (event !== 'run') return
    const run: unknown = JSON.parse(data)
    if (!isRun(run)) throw new Error(`Unexpected run event: ${data.slice(0, 200)}`)
    onRun(run)
  })
  const decoder = new TextDecoder()
  const reader = body.getReader()
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      parser.push(decoder.decode(value, { stream: true }))
    }
    parser.push(decoder.decode())
    parser.end()
  } finally {
    reader.releaseLock()
  }
}
