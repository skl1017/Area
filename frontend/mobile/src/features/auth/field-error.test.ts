import { registerSchema } from '@area/shared/validation'
import { describe, expect, it } from 'vitest'
import { fieldErrorKey } from './field-error'

describe('fieldErrorKey', () => {
  it('returns the key of the first zod issue', () => {
    const result = registerSchema.safeParse({ email: 'x', password: 'a'.repeat(12), confirm: 'b' })
    const issues = result.error?.issues ?? []

    expect(fieldErrorKey(issues.filter((issue) => issue.path[0] === 'email'))).toBe(
      'auth.fields.emailInvalid',
    )
    expect(fieldErrorKey(issues.filter((issue) => issue.path[0] === 'confirm'))).toBe(
      'auth.fields.confirmMismatch',
    )
  })

  it('returns nothing for a valid field or an unknown message', () => {
    expect(fieldErrorKey([])).toBeUndefined()
    expect(fieldErrorKey([{ message: 'other' }, 'x'])).toBeUndefined()
  })
})
