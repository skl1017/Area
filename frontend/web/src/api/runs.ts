// run-service calls needed to follow a test run, bound to the web clients.
import { runQueryOptions, streamRunEvents as streamRunEventsWith } from '@area/shared/api/runs'
import type { Run } from '@area/shared/api/types'
import { api } from '@/api/client'

export { isRunFinished, isRunTerminal, runKeys } from '@area/shared/api/runs'

export function runQuery(runId: string) {
  return runQueryOptions(api, runId)
}

export type StreamRun = { runId: string; onRun: (run: Run) => void; signal?: AbortSignal }

// Follows a run live (GET /runs/{runId}/events) through fetch, so the Bearer
// token stays in a header. Resolves when the server ends the stream.
export function streamRunEvents(stream: StreamRun): Promise<void> {
  return streamRunEventsWith(api, stream)
}
