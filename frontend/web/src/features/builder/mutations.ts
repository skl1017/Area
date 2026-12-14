import type { WorkflowInput } from '@area/shared/api/types'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { createWorkflow, updateWorkflow, workflowKeys } from '@/api/workflows'
import { apiErrorMessage } from '@/lib/api-error'

export type SaveWorkflow = {
  // Absent: the workflow is created (version 1, disabled).
  workflowId?: string
  input: WorkflowInput
}

// POST for a new workflow, PUT (a new immutable version) otherwise. The saved
// workflow goes straight into the cache of its detail query. A 422 is placed
// on the steps by the caller, from the `input` it sent.
export function useSaveWorkflow() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ workflowId, input }: SaveWorkflow) =>
      workflowId ? updateWorkflow({ workflowId, input }) : createWorkflow(input),
    onSuccess: (workflow) => {
      queryClient.setQueryData(workflowKeys.detail(workflow.id), workflow)
      toast.success(t('builder.toast.saved', { name: workflow.name, version: workflow.version }))
      return queryClient.invalidateQueries({ queryKey: workflowKeys.lists() })
    },
    onError: (error) => {
      console.error('Failed to save the workflow', error)
      toast.error(apiErrorMessage(t, error))
    },
  })
}
