// hook-service, bound to the web clients. GET /webhooks pages with an
// opaque cursor only: no total, no sort, no filter.

import type { Webhook, WebhookCreateInput } from '@area/shared/api/types'
import {
  createWebhook as createWebhookWith,
  deleteWebhook as deleteWebhookWith,
  rotateWebhookToken as rotateWebhookTokenWith,
  type UpdateWebhook,
  updateWebhook as updateWebhookWith,
  type WebhookListParams,
  webhookKeys,
  webhookListQueryOptions,
  webhookSamplesQueryOptions,
} from '@area/shared/api/webhooks'
import { keepPreviousData, queryOptions } from '@tanstack/react-query'
import { api } from '@/api/client'

export { type UpdateWebhook, type WebhookListParams, webhookKeys }

/** Upper bound of GET /webhooks; enough for the builder picker. */
export const BUILDER_WEBHOOK_LIST_LIMIT = 100

export function builderWebhooksQuery() {
  return webhookListQuery({ limit: BUILDER_WEBHOOK_LIST_LIMIT })
}

// Keeps the current page on screen while the next one loads (no skeleton on
// a page change, see .claude/rules/loading-states.md).
export function webhookListQuery(params: WebhookListParams) {
  return queryOptions({
    ...webhookListQueryOptions(api, params),
    placeholderData: keepPreviousData,
  })
}

export function webhookSamplesQuery(webhookId: string) {
  return webhookSamplesQueryOptions(api, webhookId)
}

export function createWebhook(input: WebhookCreateInput): Promise<Webhook> {
  return createWebhookWith(api, input)
}

export function updateWebhook(update: UpdateWebhook): Promise<Webhook> {
  return updateWebhookWith(api, update)
}

export function deleteWebhook(webhookId: string): Promise<void> {
  return deleteWebhookWith(api, webhookId)
}

export function rotateWebhookToken(webhookId: string): Promise<Webhook> {
  return rotateWebhookTokenWith(api, webhookId)
}
