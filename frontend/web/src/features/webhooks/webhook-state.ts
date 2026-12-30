import type { Webhook } from '@area/shared/api/types'

export type WebhookLifecycleState = 'missing_secret' | 'awaiting_first_call' | 'active'

export const SIGNED_WEBHOOK_SOURCES = [
  'github',
  'linear',
] as const satisfies readonly Webhook['source'][]

export function isSignedWebhookSource(
  source: Webhook['source'],
): source is (typeof SIGNED_WEBHOOK_SOURCES)[number] {
  return (SIGNED_WEBHOOK_SOURCES as readonly Webhook['source'][]).includes(source)
}

// List status: signing secret missing (GitHub / Linear), waiting for the first
// delivery, or at least one accepted call recorded.
export function webhookLifecycleState(webhook: Webhook): WebhookLifecycleState {
  const verifiesSignature = isSignedWebhookSource(webhook.source)
  if (verifiesSignature && !webhook.hasSecret) return 'missing_secret'
  if (webhook.lastReceivedAt === null) return 'awaiting_first_call'
  return 'active'
}
