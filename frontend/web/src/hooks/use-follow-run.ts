import { pollUntilFinished } from '@area/shared/api/runs'
import type { Run } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { useEffect } from 'react'
import { runEventsQuery, runQuery } from '@/api/runs'

export type FollowedRun = {
  run: Run | undefined
  error: unknown
  // False once the event stream failed: the run is polled instead.
  live: boolean
}

// Follows a run: the event stream fills the cache of runQuery; if it
// cannot be read, runQuery polls until the run is finished. Either way, the
// run is read from TanStack Query.
export function useFollowRun(runId: string | null): FollowedRun {
  const id = runId ?? ''
  const stream = useQuery({ ...runEventsQuery(id), enabled: runId !== null })
  const live = !stream.isError
  const run = useQuery({
    ...runQuery(id),
    enabled: runId !== null && !live,
    refetchInterval: pollUntilFinished,
  })

  useEffect(() => {
    if (stream.error) console.warn('Run events unavailable, polling the run instead', stream.error)
  }, [stream.error])

  return { run: run.data, error: live ? null : run.error, live }
}
