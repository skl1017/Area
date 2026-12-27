import { describe, expect, it } from 'vitest'
import {
  WEBHOOK_SECRET_MAX,
  WEBHOOK_SECRET_MIN,
  webhookCreateSchema,
  webhookReplaceSecretSchema,
} from './webhooks'

function messages(result: {
  success: boolean
  error?: { issues: { path: PropertyKey[]; message: string }[] }
}) {
  return Object.fromEntries((result.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]))
}

describe('webhookCreateSchema', () => {
  it('accepts each source with a trimmed name', () => {
    for (const source of ['github', 'linear', 'custom'] as const) {
      expect(
        webhookCreateSchema.safeParse({ name: '  Inbound  ', source, secret: '' }).success,
      ).toBe(true)
    }
  })

  it('rejects a secret on custom webhooks', () => {
    expect(
      messages(
        webhookCreateSchema.safeParse({
          name: 'Hook',
          source: 'custom',
          secret: 'should-not-be-here',
        }),
      ),
    ).toEqual({ secret: 'webhooks.form.fields.secretNotForCustom' })
  })

  it('allows an empty secret for signed sources at creation', () => {
    expect(
      webhookCreateSchema.safeParse({ name: 'Hook', source: 'linear', secret: '' }).success,
    ).toBe(true)
    expect(
      webhookCreateSchema.safeParse({ name: 'Hook', source: 'github', secret: '   ' }).success,
    ).toBe(true)
  })

  it('enforces secret length when a signed source provides one', () => {
    const short = 'x'.repeat(WEBHOOK_SECRET_MIN - 1)
    const long = 'x'.repeat(WEBHOOK_SECRET_MAX + 1)
    const ok = 'x'.repeat(WEBHOOK_SECRET_MIN)

    expect(
      messages(webhookCreateSchema.safeParse({ name: 'Hook', source: 'github', secret: short })),
    ).toEqual({ secret: 'webhooks.form.fields.secretLength' })
    expect(
      messages(webhookCreateSchema.safeParse({ name: 'Hook', source: 'linear', secret: long })),
    ).toEqual({ secret: 'webhooks.form.fields.secretLength' })
    expect(
      webhookCreateSchema.safeParse({ name: 'Hook', source: 'github', secret: ok }).success,
    ).toBe(true)
  })
})

describe('webhookReplaceSecretSchema', () => {
  it('requires a secret within hook-service limits', () => {
    expect(webhookReplaceSecretSchema.safeParse({ secret: 'x'.repeat(8) }).success).toBe(false)
    expect(webhookReplaceSecretSchema.safeParse({ secret: 'x'.repeat(16) }).success).toBe(true)
  })
})
