// run-service, bound to the web clients.
import { isApiError } from '@area/shared/api/problem'
import {
  isRunFinished,
  isRunTerminal,
  type RunListParams,
  runKeys,
  runListQueryOptions,
  runQueryOptions,
  streamRunEvents,
} from '@area/shared/api/runs'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { api } from '@/api/client'

export { isRunFinished, isRunTerminal, runKeys } from '@area/shared/api/runs'

const LIST_POLL_INTERVAL_MS = 5_000

export function runListQuery(params: RunListParams) {
  return queryOptions({
    ...runListQueryOptions(api, params),
    placeholderData: keepPreviousData,
    refetchInterval: (query) =>
      query.state.data?.items.some((run) => !isRunTerminal(run.status))
        ? LIST_POLL_INTERVAL_MS
        : false,
  })
}

export function runQuery(runId: string) {
  return runQueryOptions(api, runId)
}

// An existing run from the history: a 404 is final, unlike right after a test.
export function runHistoryQuery(runId: string) {
  return queryOptions({
    ...runQuery(runId),
    retry: (failureCount, error) =>
      !(isApiError(error) && error.status === 404) && failureCount < 1,
  })
}

// The stream ended while the run was not finished: the server closes it 10 s
// after the run became terminal, even if a step is still pending.
export class RunStreamEndedEarlyError extends Error {
  constructor(runId: string) {
    super(`The event stream of run ${runId} ended before the run was finished`)
    this.name = 'RunStreamEndedEarlyError'
  }
}

// Follows a run live (GET /runs/{runId}/events, read with fetch so the Bearer
// token stays in a header): each state of the run is written into the cache
// of runQuery, which components read. Resolves once the server ends the
// stream, after reading the run once more, since the stream may end before a
// late step event. If the stream fails, or ends on a run still not finished,
// it fails and the caller polls runQuery instead.
export function runEventsQuery(runId: string) {
  const run = runQuery(runId)
  return queryOptions({
    // Beside the run's key, not under it: invalidating the run never restarts
    // the stream.
    queryKey: [...runKeys.all, 'events', runId] as const,
    queryFn: async ({ signal, client }) => {
      await streamRunEvents(api, {
        runId,
        signal,
        onRun: (next) => client.setQueryData(run.queryKey, next),
      })
      const last = await client.fetchQuery({ ...run, staleTime: 0 })
      if (!isRunFinished(last)) throw new RunStreamEndedEarlyError(runId)
      return true
    },
    // The run answers 404 for a moment after the test is queued.
    retry: run.retry,
    retryDelay: run.retryDelay,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  })
}
