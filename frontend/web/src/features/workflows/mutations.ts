import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { runKeys } from '@/api/runs'
import {
  deleteWorkflow,
  disableWorkflow,
  enableWorkflow,
  exportWorkflow,
  importWorkflow,
  testWorkflow,
  workflowKeys,
} from '@/api/workflows'
import { apiErrorCode, apiErrorMessage } from '@/lib/api-error'
import { downloadFile, templateFileName } from '@/lib/download'

// Enabling, testing and exporting answer 409 WORKFLOW_NEEDS_UPDATE when a node changed in
// the catalog: the toast leads to the builder, where saving a new version fixes
// it, and the list is read again so its "needs update" mark is current.
function useWorkflowActionError() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  return useCallback(
    (error: unknown, workflowId: string) => {
      if (apiErrorCode(error) !== 'WORKFLOW_NEEDS_UPDATE') {
        toast.error(apiErrorMessage(t, error))
        return
      }
      toast.error(apiErrorMessage(t, error), {
        action: {
          label: t('workflows.actions.openEditor'),
          onClick: () => void navigate({ to: '/workflows/$workflowId', params: { workflowId } }),
        },
      })
      return queryClient.invalidateQueries({ queryKey: workflowKeys.all })
    },
    [t, queryClient, navigate],
  )
}

type SetEnabled = { workflowId: string; enabled: boolean }

export function useSetWorkflowEnabled() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const onActionError = useWorkflowActionError()

  return useMutation({
    mutationFn: ({ workflowId, enabled }: SetEnabled) =>
      enabled ? enableWorkflow(workflowId) : disableWorkflow(workflowId),
    onSuccess: ({ name, enabled }) => {
      toast.success(
        enabled ? t('workflows.toast.enabled', { name }) : t('workflows.toast.disabled', { name }),
      )
      // Returned so the switch stays locked until the list shows the new state.
      return queryClient.invalidateQueries({ queryKey: workflowKeys.all })
    },
    onError: (error, { workflowId }) => {
      console.error('Failed to change the workflow state', error)
      return onActionError(error, workflowId)
    },
  })
}

// Queues one run of the latest version with a sample event.
export function useTestWorkflow() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const onActionError = useWorkflowActionError()

  return useMutation({
    mutationFn: (workflowId: string) => testWorkflow({ workflowId }),
    onSuccess: ({ runId }) => {
      toast.success(t('workflows.toast.testQueued'), {
        description: t('workflows.toast.runId', { runId }),
      })
      void queryClient.invalidateQueries({ queryKey: runKeys.lists() })
    },
    onError: (error, workflowId) => {
      console.error('Failed to test the workflow', error)
      return onActionError(error, workflowId)
    },
  })
}

// Downloads the latest version as a template file to share.
export function useExportWorkflow() {
  const { t } = useTranslation()
  const onActionError = useWorkflowActionError()

  return useMutation({
    mutationFn: ({ workflowId }: { workflowId: string; name: string }) =>
      exportWorkflow(workflowId),
    onSuccess: (file, { name }) => {
      downloadFile(file, templateFileName(name))
      toast.success(t('workflows.toast.exported', { name }), {
        description: t('workflows.toast.exportedHint'),
      })
    },
    onError: (error, { workflowId }) => {
      console.error('Failed to export the workflow', error)
      return onActionError(error, workflowId)
    },
  })
}

// The imported workflow is disabled: the toast leads to it. The dialog shows
// the error.
export function useImportWorkflow() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const navigate = useNavigate()

  return useMutation({
    mutationFn: importWorkflow,
    onSuccess: ({ id: workflowId, name }) => {
      toast.success(t('workflows.toast.imported', { name }), {
        action: {
          label: t('workflows.actions.openEditor'),
          onClick: () => void navigate({ to: '/workflows/$workflowId', params: { workflowId } }),
        },
      })
      return queryClient.invalidateQueries({ queryKey: workflowKeys.all })
    },
    onError: (error) => {
      console.error('Failed to import the workflow', error)
    },
  })
}

export function useDeleteWorkflow() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: deleteWorkflow,
    onSuccess: (_, workflowId) => {
      queryClient.removeQueries({ queryKey: workflowKeys.detail(workflowId) })
      toast.success(t('workflows.toast.deleted'))
      return queryClient.invalidateQueries({ queryKey: workflowKeys.all })
    },
    onError: (error) => {
      console.error('Failed to delete the workflow', error)
      toast.error(apiErrorMessage(t, error))
    },
  })
}
