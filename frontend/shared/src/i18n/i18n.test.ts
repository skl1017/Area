import { describe, expect, it } from 'vitest'
import { KNOWN_CODES } from '../api/problem'
import en from './en.json'
import fr from './fr.json'
import { mergeTranslations, workflowErrorKey } from './index'

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix]
  return Object.entries(value).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key),
  )
}

describe('shared translations', () => {
  it('have the same keys in French and English', () => {
    expect(keys(fr).sort()).toEqual(keys(en).sort())
  })

  it('explain every error code errorKey can return', () => {
    for (const code of [...KNOWN_CODES, 'NETWORK', 'UNKNOWN']) {
      expect(en.errors).toHaveProperty(code)
    }
  })

  it('give each workflow issue code its key, with a fallback', () => {
    expect(workflowErrorKey('MERGE')).toBe('workflowErrors.MERGE')
    expect(workflowErrorKey('NEW_RULE')).toBe('workflowErrors.UNKNOWN')
    expect(workflowErrorKey('toString')).toBe('workflowErrors.UNKNOWN')
  })
})

describe('mergeTranslations', () => {
  it('merges nested keys, the client winning on a conflict', () => {
    const merged = mergeTranslations(
      { auth: { fields: { email: 'E-mail' } }, errors: { UNKNOWN: 'Oops' } },
      { auth: { login: { title: 'Log in' } }, errors: { UNKNOWN: 'Something went wrong' } },
    )

    expect(merged).toEqual({
      auth: { fields: { email: 'E-mail' }, login: { title: 'Log in' } },
      errors: { UNKNOWN: 'Something went wrong' },
    })
  })
})
