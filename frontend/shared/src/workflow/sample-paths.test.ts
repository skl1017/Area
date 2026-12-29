import { describe, expect, it } from 'vitest'
import { samplePaths } from './sample-paths'

describe('samplePaths', () => {
  it('lists identifier keys with previews and skips invalid ones', () => {
    const paths = samplePaths({
      title: 'Hello',
      'user-id': 'skip',
      nested: { count: 3 },
    })

    expect(paths.map((p) => p.path)).toEqual(['title', 'nested', 'nested.count'])
    expect(paths[0]?.preview).toBe('Hello')
    expect(paths[2]?.preview).toBe('3')
  })

  it('descends into arrays with numeric index segments', () => {
    const paths = samplePaths({
      labels: ['a', 'b'],
      fields: [{ value: 'x' }, { value: 'y' }],
      issue: { title: 'x' },
    })

    expect(paths.map((p) => p.path)).toEqual([
      'labels',
      'labels[0]',
      'labels[1]',
      'fields',
      'fields[0]',
      'fields[0].value',
      'fields[1]',
      'fields[1].value',
      'issue',
      'issue.title',
    ])
    expect(paths[0]?.preview).toBe('[2]')
    expect(paths[1]?.preview).toBe('a')
    expect(paths[5]?.preview).toBe('x')
  })

  it('stops at max depth, max paths and max items per array', () => {
    const deep = { a: { b: { c: { d: { e: { f: 'leaf' } } } } } }
    expect(samplePaths(deep, { maxDepth: 2 }).map((p) => p.path)).toEqual(['a', 'a.b'])

    const wide: Record<string, number> = {}
    for (let i = 0; i < 80; i++) wide[`k${i}`] = i
    expect(samplePaths(wide, { maxPaths: 10 })).toHaveLength(10)

    const longArray = { items: Array.from({ length: 20 }, (_, i) => i) }
    const indexed = samplePaths(longArray, { maxItems: 3 }).map((p) => p.path)
    expect(indexed).toEqual(['items', 'items[0]', 'items[1]', 'items[2]'])
  })

  it('returns nothing for non-objects', () => {
    expect(samplePaths(null)).toEqual([])
    expect(samplePaths('text')).toEqual([])
    expect(samplePaths([])).toEqual([])
  })
})
