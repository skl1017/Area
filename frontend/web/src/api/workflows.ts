// workflow-service, bound to the web clients. GET /workflows pages with an
// opaque cursor only: no total, no sort, no filter.

import type { TestOutput, Workflow, WorkflowInput } from '@area/shared/api/types'
import {
  createWorkflow as createWorkflowWith,
  deleteWorkflow as deleteWorkflowWith,
  disableWorkflow as disableWorkflowWith,
  enableWorkflow as enableWorkflowWith,
  exportWorkflow as exportWorkflowWith,
  type ImportWorkflow,
  importWorkflow as importWorkflowWith,
  type TestWorkflow,
  testWorkflow as testWorkflowWith,
  type UpdateWorkflow,
  updateWorkflow as updateWorkflowWith,
  type WorkflowListParams,
  workflowKeys,
  workflowListQueryOptions,
  workflowQueryOptions,
} from '@area/shared/api/workflows'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { api } from '@/api/client'

export { type TestWorkflow, type UpdateWorkflow, type WorkflowListParams, workflowKeys }

// Keeps the current page on screen while the next one loads (no skeleton on
// a page change, see .claude/rules/loading-states.md).
export function workflowListQuery(params: WorkflowListParams) {
  return queryOptions({
    ...workflowListQueryOptions(api, params),
    placeholderData: keepPreviousData,
  })
}

export function workflowQuery(workflowId: string) {
  return workflowQueryOptions(api, workflowId)
}

export function createWorkflow(input: WorkflowInput): Promise<Workflow> {
  return createWorkflowWith(api, input)
}

export function updateWorkflow(update: UpdateWorkflow): Promise<Workflow> {
  return updateWorkflowWith(api, update)
}

export function deleteWorkflow(workflowId: string): Promise<void> {
  return deleteWorkflowWith(api, workflowId)
}

export function enableWorkflow(workflowId: string): Promise<Workflow> {
  return enableWorkflowWith(api, workflowId)
}

export function disableWorkflow(workflowId: string): Promise<Workflow> {
  return disableWorkflowWith(api, workflowId)
}

export function exportWorkflow(workflowId: string): Promise<Blob> {
  return exportWorkflowWith(api, workflowId)
}

export function importWorkflow(input: ImportWorkflow): Promise<Workflow> {
  return importWorkflowWith(api, input)
}

export function testWorkflow(test: TestWorkflow): Promise<TestOutput> {
  return testWorkflowWith(api, test)
}
