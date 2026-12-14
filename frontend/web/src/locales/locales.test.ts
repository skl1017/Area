import { expect, it } from 'vitest'
import { webLocales } from '@/locales'

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix]
  return Object.entries(value).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key),
  )
}

const french = new Map<string, unknown>(Object.entries(webLocales.fr))

it.each(Object.entries(webLocales.en))(
  'has the same keys in French and English in %s.json',
  (file, english) => {
    expect(keys(french.get(file)).sort()).toEqual(keys(english).sort())
  },
)

it('has a file for every feature in both languages', () => {
  expect([...french.keys()].sort()).toEqual(Object.keys(webLocales.en).sort())
})
