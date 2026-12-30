import { WEBHOOK_SECRET_MAX, WEBHOOK_SECRET_MIN } from '@area/shared/validation'
import { describe, expect, it } from 'vitest'
import { generateWebhookSecret } from '@/lib/webhook-secret'

describe('generateWebhookSecret', () => {
  it('returns a hex string within hook-service limits', () => {
    const secret = generateWebhookSecret()
    expect(secret).toMatch(/^[0-9a-f]{32}$/)
    expect(secret.length).toBeGreaterThanOrEqual(WEBHOOK_SECRET_MIN)
    expect(secret.length).toBeLessThanOrEqual(WEBHOOK_SECRET_MAX)
  })
})
