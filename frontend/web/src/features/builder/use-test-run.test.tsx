import type { Run } from '@area/shared/api/types'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { renderHook, waitFor } from '@testing-library/react'
import type { ReactNode } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useTestRun } from '@/features/builder/use-test-run'
import { json, mockApi } from '@/test/api'

const RUN_ID = '0193a6c4-0000-7000-8000-000000000001'

function run(step: Run['steps'][number]['status']): Run {
  return {
    id: RUN_ID,
    workflowId: '0193a6c4-0000-7000-8000-000000000002',
    workflowVersion: 1,
    mode: 'test',
    status: 'succeeded',
    triggerEventKey: null,
    createdAt: '2026-12-14T10:00:00Z',
    startedAt: '2026-12-14T10:00:01Z',
    finishedAt: '2026-12-14T10:00:02Z',
    durationMs: 1000,
    error: null,
    steps: [
      {
        nodeId: 'comment',
        nodeType: 'github.comment_issue',
        status: step,
        attempt: 1,
        itemsIn: [],
        itemsOut: [],
        truncated: false,
        error: null,
        startedAt: null,
        finishedAt: null,
        durationMs: null,
      },
    ],
  }
}

function sse(...runs: Run[]): Response {
  const body = runs.map((r) => `event: run\ndata: ${JSON.stringify(r)}\n\n`).join('')
  return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
}

function wrapper({ children }: { children: ReactNode }) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  return <QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('useTestRun', () => {
  it('polls the run when the stream ends before a pending step settles', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    // The server closes the stream 10 s after the run became terminal, even
    // with a step still pending; the step only settles a little later.
    const answers = [run('pending'), run('pending'), run('succeeded')]
    mockApi({
      [`GET /api/v1/runs/${RUN_ID}/events`]: () => sse(run('pending')),
      [`GET /api/v1/runs/${RUN_ID}`]: () => json(answers.length > 1 ? answers.shift() : answers[0]),
    })

    const { result } = renderHook(() => useTestRun(RUN_ID), { wrapper })

    await waitFor(() => expect(result.current.run?.steps[0]?.status).toBe('succeeded'), {
      timeout: 4_000,
    })
    expect(result.current.live).toBe(false)
  })
})
