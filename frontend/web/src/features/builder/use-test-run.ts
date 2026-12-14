import { pollUntilFinished } from '@area/shared/api/runs'
import type { Run } from '@area/shared/api/types'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect } from 'react'
import { runKeys, runQuery, streamRunEvents } from '@/api/runs'

export type TestRun = {
  run: Run | undefined
  error: unknown
  // False once the event stream failed: the run is polled instead.
  live: boolean
}

// Follows a test run. The event stream (GET /runs/{runId}/events, read with
// fetch so the token stays in a header) writes each state of the run into the
// cache of runQuery; if it cannot be read, runQuery polls until the run is
// finished. Either way, components read the run from TanStack Query.
export function useTestRun(runId: string | null): TestRun {
  const queryClient = useQueryClient()
  const id = runId ?? ''
  const base = runQuery(id)

  const stream = useQuery({
    queryKey: [...runKeys.all, 'events', id] as const,
    queryFn: async ({ signal }) => {
      await streamRunEvents({
        runId: id,
        signal,
        onRun: (run) => queryClient.setQueryData(base.queryKey, run),
      })
      // The stream may end before a late step event: the run is read once more.
      await queryClient.fetchQuery({ ...base, staleTime: 0 })
      return true
    },
    enabled: runId !== null,
    // The run answers 404 for a moment after the test is queued.
    retry: base.retry,
    retryDelay: base.retryDelay,
    staleTime: Number.POSITIVE_INFINITY,
    refetchOnWindowFocus: false,
  })

  const live = !stream.isError
  const run = useQuery({
    ...base,
    enabled: runId !== null && !live,
    refetchInterval: pollUntilFinished,
  })

  useEffect(() => {
    if (stream.error) console.warn('Run events unavailable, polling the run instead', stream.error)
  }, [stream.error])

  return { run: run.data, error: live ? null : run.error, live }
}
