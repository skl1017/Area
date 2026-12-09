import { expect, it } from 'vitest'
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
