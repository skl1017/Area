import type { TestInput, WebhookSample } from '@area/shared/api/types'
import { WEBHOOK_RECEIVED } from '@area/shared/workflow'
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { runKeys } from '@/api/runs'
import { webhookSamplesQuery } from '@/api/webhooks'
import {
  deleteWorkflow,
  disableWorkflow,
  enableWorkflow,
  testWorkflow,
  workflowKeys,
  workflowQuery,
} from '@/api/workflows'
import { apiErrorCode, apiErrorMessage } from '@/lib/api-error'

export class MissingWebhookSampleError extends Error {
  constructor() {
    super('missing webhook sample')
    this.name = 'MissingWebhookSampleError'
  }
}

function latestSample(items: readonly WebhookSample[]): WebhookSample | undefined {
  return items.reduce<WebhookSample | undefined>((latest, sample) => {
    if (!latest || sample.receivedAt > latest.receivedAt) return sample
    return latest
  }, undefined)
}

// The builder already caches GET /webhooks/{id}/samples for the reference
// picker: staleTime 'static' reuses that entry when it is still there.
async function webhookTestTriggerData(
  queryClient: QueryClient,
  workflowId: string,
): Promise<TestInput['triggerData'] | undefined> {
  const workflow = await queryClient.query({ ...workflowQuery(workflowId), staleTime: 'static' })
  if (workflow.trigger.type !== WEBHOOK_RECEIVED) return undefined

  const webhookId = workflow.trigger.config.webhookId
  if (typeof webhookId !== 'string' || webhookId === '') throw new MissingWebhookSampleError()

  const samples = await queryClient.query({
    ...webhookSamplesQuery(webhookId),
    staleTime: 'static',
  })
  const sample = latestSample(samples.items)
  if (!sample) throw new MissingWebhookSampleError()

  return { event: sample.event, body: sample.body }
}

// Enabling and testing answer 409 WORKFLOW_NEEDS_UPDATE when a node changed in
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

type TestWorkflowVars = { workflowId: string; triggerType: string }

// Queues one run of the latest version. A webhook trigger sends the latest
// stored sample as triggerData; other triggers leave the body empty so the
// server fills neutral values.
export function useTestWorkflow() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const onActionError = useWorkflowActionError()

  return useMutation({
    mutationFn: async ({ workflowId, triggerType }: TestWorkflowVars) => {
      if (triggerType !== WEBHOOK_RECEIVED) return testWorkflow({ workflowId })
      const triggerData = await webhookTestTriggerData(queryClient, workflowId)
      return testWorkflow({ workflowId, triggerData })
    },
    onSuccess: ({ runId }) => {
      toast.success(t('workflows.toast.testQueued'), {
        description: t('workflows.toast.runId', { runId }),
      })
      void queryClient.invalidateQueries({ queryKey: runKeys.lists() })
    },
    onError: (error, { workflowId }) => {
      if (error instanceof MissingWebhookSampleError) {
        toast.error(t('workflows.toast.webhookSampleMissing'))
        return
      }
      console.error('Failed to test the workflow', error)
      return onActionError(error, workflowId)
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
