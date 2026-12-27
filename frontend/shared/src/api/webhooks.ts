// Calls to hook-service: the user's inbound webhooks.
import { queryOptions } from '@tanstack/react-query'
import type { ApiClients } from './client'
import { send } from './problem'
import type { Webhook, WebhookCreateInput, WebhookSampleList, WebhookUpdateInput } from './types'

// The contract pages with an opaque cursor only: no total, sort or filter.
export type WebhookListParams = { limit?: number; cursor?: string }

export const webhookKeys = {
  all: ['webhooks'] as const,
  lists: () => [...webhookKeys.all, 'list'] as const,
  list: (params: WebhookListParams) => [...webhookKeys.lists(), params] as const,
  details: () => [...webhookKeys.all, 'detail'] as const,
  detail: (webhookId: string) => [...webhookKeys.details(), webhookId] as const,
  samples: (webhookId: string) => [...webhookKeys.detail(webhookId), 'samples'] as const,
}

export function webhookListQueryOptions(api: ApiClients, params: WebhookListParams = {}) {
  return queryOptions({
    queryKey: webhookKeys.list(params),
    queryFn: ({ signal }) =>
      send(() => api.hook.GET('/api/v1/webhooks', { params: { query: params }, signal })),
  })
}

export function webhookSamplesQueryOptions(api: ApiClients, webhookId: string) {
  return queryOptions({
    queryKey: webhookKeys.samples(webhookId),
    queryFn: ({ signal }) =>
      send(() =>
        api.hook.GET('/api/v1/webhooks/{webhookId}/samples', {
          params: { path: { webhookId } },
          signal,
        }),
      ),
  })
}

export function createWebhook(api: ApiClients, input: WebhookCreateInput): Promise<Webhook> {
  return send(() => api.hook.POST('/api/v1/webhooks', { body: input }))
}

export type UpdateWebhook = { webhookId: string; input: WebhookUpdateInput }

export function updateWebhook(
  api: ApiClients,
  { webhookId, input }: UpdateWebhook,
): Promise<Webhook> {
  return send(() =>
    api.hook.PATCH('/api/v1/webhooks/{webhookId}', {
      params: { path: { webhookId } },
      body: input,
    }),
  )
}

export async function deleteWebhook(api: ApiClients, webhookId: string): Promise<void> {
  await send(() =>
    api.hook.DELETE('/api/v1/webhooks/{webhookId}', {
      params: { path: { webhookId } },
    }),
  )
}

// `custom` only. The previous URL token stops working immediately.
export function rotateWebhookToken(api: ApiClients, webhookId: string): Promise<Webhook> {
  return send(() =>
    api.hook.POST('/api/v1/webhooks/{webhookId}/rotate-token', {
      params: { path: { webhookId } },
    }),
  )
}

export type { WebhookSampleList }
