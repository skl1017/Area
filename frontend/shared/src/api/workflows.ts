// Calls to workflow-service: the user's workflows.
import { queryOptions } from '@tanstack/react-query'
import type { ApiClients } from './client'
import { send } from './problem'
import type { TestInput, TestOutput, Workflow, WorkflowInput } from './types'

// The contract pages with an opaque cursor only: no total, sort or filter.
export type WorkflowListParams = { limit?: number; cursor?: string }

export const workflowKeys = {
  all: ['workflows'] as const,
  lists: () => [...workflowKeys.all, 'list'] as const,
  list: (params: WorkflowListParams) => [...workflowKeys.lists(), params] as const,
  details: () => [...workflowKeys.all, 'detail'] as const,
  detail: (workflowId: string) => [...workflowKeys.details(), workflowId] as const,
}

export function workflowListQueryOptions(api: ApiClients, params: WorkflowListParams = {}) {
  return queryOptions({
    queryKey: workflowKeys.list(params),
    queryFn: ({ signal }) =>
      send(() => api.workflow.GET('/api/v1/workflows', { params: { query: params }, signal })),
  })
}

export function workflowQueryOptions(api: ApiClients, workflowId: string) {
  return queryOptions({
    queryKey: workflowKeys.detail(workflowId),
    queryFn: ({ signal }) =>
      send(() =>
        api.workflow.GET('/api/v1/workflows/{workflowId}', {
          params: { path: { workflowId } },
          signal,
        }),
      ),
  })
}

// Version 1, disabled. A 422 lists every error at once (see workflow/errors).
export function createWorkflow(api: ApiClients, input: WorkflowInput): Promise<Workflow> {
  return send(() => api.workflow.POST('/api/v1/workflows', { body: input }))
}

export type UpdateWorkflow = { workflowId: string; input: WorkflowInput }

// Saves an immutable version `version + 1`, which becomes the active one.
export function updateWorkflow(
  api: ApiClients,
  { workflowId, input }: UpdateWorkflow,
): Promise<Workflow> {
  return send(() =>
    api.workflow.PUT('/api/v1/workflows/{workflowId}', {
      params: { path: { workflowId } },
      body: input,
    }),
  )
}

export async function deleteWorkflow(api: ApiClients, workflowId: string): Promise<void> {
  await send(() =>
    api.workflow.DELETE('/api/v1/workflows/{workflowId}', {
      params: { path: { workflowId } },
    }),
  )
}

// Idempotent. 409 WORKFLOW_NEEDS_UPDATE when a node changed in the catalog.
export function enableWorkflow(api: ApiClients, workflowId: string): Promise<Workflow> {
  return send(() =>
    api.workflow.POST('/api/v1/workflows/{workflowId}/enable', {
      params: { path: { workflowId } },
    }),
  )
}

export function disableWorkflow(api: ApiClients, workflowId: string): Promise<Workflow> {
  return send(() =>
    api.workflow.POST('/api/v1/workflows/{workflowId}/disable', {
      params: { path: { workflowId } },
    }),
  )
}

// The template file, byte for byte as the server wrote it: save it unchanged.
export function exportWorkflow(api: ApiClients, workflowId: string): Promise<Blob> {
  return send(() =>
    api.workflow.GET('/api/v1/workflows/{workflowId}/export', {
      params: { path: { workflowId } },
      parseAs: 'blob',
    }),
  )
}

export type ImportWorkflow = {
  // The exported file, sent byte for byte: its signature covers every byte.
  file: Blob
  // The importer's connection for each service the file needs.
  connections: Record<string, string>
}

// Creates a disabled workflow, or nothing at all.
export function importWorkflow(
  api: ApiClients,
  { file, connections }: ImportWorkflow,
): Promise<Workflow> {
  return send(() =>
    api.workflow.POST('/api/v1/workflows/import', {
      params: { query: { connections } },
      // The generated type of a binary body is `string`.
      body: file as unknown as string,
      bodySerializer: (body) => body,
      headers: { 'Content-Type': 'application/octet-stream' },
    }),
  )
}

export type TestWorkflow = { workflowId: string; triggerData?: TestInput['triggerData'] }

// Queues a test run of the latest version and answers before it starts:
// follow it with runQueryOptions or streamRunEvents (api/runs).
export function testWorkflow(
  api: ApiClients,
  { workflowId, triggerData }: TestWorkflow,
): Promise<TestOutput> {
  return send(() =>
    api.workflow.POST('/api/v1/workflows/{workflowId}/test', {
      params: { path: { workflowId } },
      body: triggerData === undefined ? {} : { triggerData },
    }),
  )
}
