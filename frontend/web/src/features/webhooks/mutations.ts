import { isApiError, isWebhookInUseError } from '@area/shared/api/problem'
import type { WebhookCreateInput } from '@area/shared/api/types'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import {
  createWebhook,
  deleteWebhook,
  rotateWebhookToken,
  type UpdateWebhook,
  updateWebhook,
  webhookKeys,
} from '@/api/webhooks'
import { apiErrorMessage } from '@/lib/api-error'

export function useCreateWebhook() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (input: WebhookCreateInput) => createWebhook(input),
    onSuccess: (webhook) => {
      toast.success(t('webhooks.toast.created', { name: webhook.name }))
      return queryClient.invalidateQueries({ queryKey: webhookKeys.all })
    },
    onError: (error) => {
      console.error('Failed to create the webhook', error)
      toast.error(apiErrorMessage(t, error))
    },
  })
}

export function useUpdateWebhook() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (update: UpdateWebhook) => updateWebhook(update),
    onSuccess: (webhook) => {
      toast.success(t('webhooks.toast.updated', { name: webhook.name }))
      return queryClient.invalidateQueries({ queryKey: webhookKeys.all })
    },
    onError: (error) => {
      console.error('Failed to update the webhook', error)
      toast.error(apiErrorMessage(t, error))
    },
  })
}

export function useSetWebhookSecret() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: ({ webhookId, secret }: { webhookId: string; secret: string }) =>
      updateWebhook({ webhookId, input: { secret } }),
    onSuccess: (webhook) => {
      toast.success(t('webhooks.toast.secretUpdated', { name: webhook.name }))
      return queryClient.invalidateQueries({ queryKey: webhookKeys.all })
    },
    onError: (error) => {
      console.error('Failed to replace the webhook secret', error)
      toast.error(apiErrorMessage(t, error))
    },
  })
}

export function useRotateWebhookToken() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: (webhookId: string) => rotateWebhookToken(webhookId),
    onSuccess: (webhook) => {
      toast.success(t('webhooks.toast.rotated', { name: webhook.name }))
      return queryClient.invalidateQueries({ queryKey: webhookKeys.all })
    },
    onError: (error) => {
      console.error('Failed to rotate the webhook URL token', error)
      toast.error(apiErrorMessage(t, error))
    },
  })
}

export function useDeleteWebhook() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()

  return useMutation({
    mutationFn: deleteWebhook,
    onSuccess: () => {
      toast.success(t('webhooks.toast.deleted'))
      return queryClient.invalidateQueries({ queryKey: webhookKeys.all })
    },
    onError: (error) => {
      console.error('Failed to delete the webhook', error)
      if (isApiError(error) && isWebhookInUseError(error)) return
      toast.error(apiErrorMessage(t, error))
    },
  })
}
