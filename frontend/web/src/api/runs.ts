// Calls to run-service (and the workflow names it needs), as TanStack Query
// hooks. Pages never call the client directly.
import { useInfiniteQuery, useQuery } from '@tanstack/react-query'
import { runClient, workflowClient } from './client'
import type { components } from './generated/run'
import { type ApiError, send } from './problem'

export type Run = components['schemas']['Run']
export type RunSummary = components['schemas']['RunSummary']
export type RunStatus = components['schemas']['RunStatus']
export type StepStatus = components['schemas']['StepStatus']
export type RunStep = components['schemas']['RunStep']

export const RUN_STATUSES: readonly RunStatus[] = [
  'queued',
  'running',
  'succeeded',
  'failed',
  'cancelled',
]

export const PAGE_SIZE = 20
// No SSE before M3: unfinished runs are polled.
export const LIST_POLL_MS = 5000
export const RUN_POLL_MS = 2000
// Right after a test run, the run may answer 404 for a short time.
const NOT_FOUND_RETRIES = 3

export type RunFilters = { status?: RunStatus; workflowId?: string }

export function isUnfinished(run: { finishedAt: string | null }): boolean {
  return run.finishedAt === null
}

// Runs of the current user, most recent first, one page per `nextCursor`.
export function useRuns(filters: RunFilters) {
  const query = useInfiniteQuery<
    components['schemas']['RunPage'],
    ApiError,
    { pages: components['schemas']['RunPage'][] },
    readonly unknown[],
    string | undefined
  >({
    queryKey: ['runs', filters],
    queryFn: ({ pageParam, signal }) =>
      send(() =>
        runClient.GET('/api/v1/runs', {
          params: { query: { ...filters, limit: PAGE_SIZE, cursor: pageParam } },
          signal,
        }),
      ),
    initialPageParam: undefined,
    getNextPageParam: (page) => page.nextCursor ?? undefined,
    refetchInterval: (q) =>
      q.state.data?.pages.some((page) => page.items.some(isUnfinished)) ? LIST_POLL_MS : false,
  })

  // A run whose createdAt moves back can show again on a later page.
  const seen = new Set<string>()
  const runs: RunSummary[] = []
  for (const page of query.data?.pages ?? []) {
    for (const run of page.items) {
      if (seen.has(run.id)) continue
      seen.add(run.id)
      runs.push(run)
    }
  }
  return { ...query, runs }
}

export function useRun(runId: string) {
  return useQuery<Run, ApiError>({
    queryKey: ['run', runId],
    queryFn: ({ signal }) =>
      send(() => runClient.GET('/api/v1/runs/{runId}', { params: { path: { runId } }, signal })),
    retry: (failures, error) => error.problem?.status === 404 && failures < NOT_FOUND_RETRIES,
    retryDelay: (attempt) => 500 * 2 ** attempt,
    refetchInterval: (q) => (q.state.data && isUnfinished(q.state.data) ? RUN_POLL_MS : false),
  })
}

// Workflow names by id, to label runs. The first 100 workflows are enough for
// a label: an unknown id is shown shortened.
export function useWorkflowNames() {
  const query = useQuery<Map<string, string>, ApiError>({
    queryKey: ['workflow-names'],
    queryFn: async ({ signal }) => {
      const page = await send(() =>
        workflowClient.GET('/api/v1/workflows', { params: { query: { limit: 100 } }, signal }),
      )
      return new Map(page.items.map((workflow) => [workflow.id, workflow.name]))
    },
  })
  return (id: string) => query.data?.get(id) ?? id.slice(0, 8)
}
