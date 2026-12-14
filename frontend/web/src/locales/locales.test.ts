import { expect, it } from 'vitest'
import commonEn from '@area/shared/i18n/en.json'
import commonFr from '@area/shared/i18n/fr.json'
import en from './en.json'
import fr from './fr.json'

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix]
  return Object.entries(value).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key),
  )
}

it('has the same keys in French and English', () => {
  expect(keys(fr).sort()).toEqual(keys(en).sort())
})

it('has the same common keys (from @area/shared) in French and English', () => {
  expect(keys(commonFr).sort()).toEqual(keys(commonEn).sort())
})
