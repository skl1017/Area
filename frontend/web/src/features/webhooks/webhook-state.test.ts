import type { Webhook } from '@area/shared/api/types'
import { describe, expect, it } from 'vitest'
import { webhookLifecycleState } from '@/features/webhooks/webhook-state'

function webhook(fields: Partial<Webhook>): Webhook {
  return {
    id: '0190b7a2-1c1e-7000-8000-000000000001',
    name: 'Hook',
    source: 'github',
    hasSecret: true,
    hookUrl: 'https://api.example.com/hooks/0190b7a2-1c1e-7000-8000-000000000001',
    createdAt: '2026-12-01T10:00:00.000Z',
    lastReceivedAt: null,
    ...fields,
  }
}

describe('webhookLifecycleState', () => {
  it('flags missing secrets on GitHub and Linear only', () => {
    expect(webhookLifecycleState(webhook({ source: 'github', hasSecret: false }))).toBe(
      'missing_secret',
    )
    expect(webhookLifecycleState(webhook({ source: 'linear', hasSecret: false }))).toBe(
      'missing_secret',
    )
    expect(webhookLifecycleState(webhook({ source: 'custom', hasSecret: false }))).toBe(
      'awaiting_first_call',
    )
  })

  it('waits for the first delivery once signing is configured', () => {
    expect(webhookLifecycleState(webhook({ lastReceivedAt: null }))).toBe('awaiting_first_call')
  })

  it('is active after at least one accepted call', () => {
    expect(webhookLifecycleState(webhook({ lastReceivedAt: '2026-12-10T12:00:00Z' }))).toBe(
      'active',
    )
  })
})
