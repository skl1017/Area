import { describe, expect, it } from 'vitest'
import en from '../locales/en.json'
import fr from '../locales/fr.json'
import { pickLanguage } from './language'

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix]
  return Object.entries(value).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key),
  )
}

describe('mobile translations', () => {
  it('have the same keys in French and English', () => {
    expect(keys(fr).sort()).toEqual(keys(en).sort())
  })
})

describe('pickLanguage', () => {
  it('follows the order of the device languages', () => {
    expect(pickLanguage(['de', 'fr', 'en'])).toBe('fr')
  })

  it('falls back to English', () => {
    expect(pickLanguage(['de', null])).toBe('en')
  })
})
