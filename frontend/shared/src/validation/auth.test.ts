import { describe, expect, it } from 'vitest'
import { fieldMessage, loginSchema, registerSchema } from './auth'

function messages(result: {
  success: boolean
  error?: { issues: { path: PropertyKey[]; message: string }[] }
}) {
  return Object.fromEntries((result.error?.issues ?? []).map((i) => [i.path.join('.'), i.message]))
}

describe('auth schemas', () => {
  it('mirror RegisterInput, with the confirmation', () => {
    expect(
      registerSchema.safeParse({
        email: 'ada@example.com',
        password: 'x'.repeat(12),
        confirm: 'x'.repeat(12),
      }).success,
    ).toBe(true)
    expect(
      messages(registerSchema.safeParse({ email: 'ada', password: 'short', confirm: 'other' })),
    ).toEqual({
      email: 'auth.fields.emailInvalid',
      password: 'auth.fields.passwordInvalid',
      confirm: 'auth.fields.confirmMismatch',
    })
    expect(
      messages(
        registerSchema.safeParse({
          email: 'ada@example.com',
          password: 'x'.repeat(129),
          confirm: 'x'.repeat(129),
        }),
      ),
    ).toEqual({
      password: 'auth.fields.passwordInvalid',
    })
    expect(
      messages(
        registerSchema.safeParse({
          email: 'ada@example.com',
          password: 'x'.repeat(12),
          confirm: 'y',
        }),
      ),
    ).toEqual({
      confirm: 'auth.fields.confirmMismatch',
    })
  })

  it('mirror LoginInput', () => {
    expect(messages(loginSchema.safeParse({ email: 'ada@example.com', password: '' }))).toEqual({
      password: 'auth.fields.passwordRequired',
    })
  })

  it('narrow a message to an i18n key', () => {
    expect(fieldMessage('auth.fields.emailInvalid')).toBe('auth.fields.emailInvalid')
    expect(fieldMessage('Invalid input')).toBeUndefined()
  })
})
