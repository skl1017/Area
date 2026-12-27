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

  it('does not descend into arrays', () => {
    const paths = samplePaths({
      labels: ['a', 'b'],
      issue: { title: 'x' },
    })

    expect(paths.map((p) => p.path)).toEqual(['labels', 'issue', 'issue.title'])
    expect(paths[0]?.preview).toBe('[2]')
  })

  it('stops at max depth and max paths', () => {
    const deep = { a: { b: { c: { d: { e: { f: 'leaf' } } } } } }
    expect(samplePaths(deep, { maxDepth: 2 }).map((p) => p.path)).toEqual(['a', 'a.b'])

    const wide: Record<string, number> = {}
    for (let i = 0; i < 80; i++) wide[`k${i}`] = i
    expect(samplePaths(wide, { maxPaths: 10 })).toHaveLength(10)
  })

  it('returns nothing for non-objects', () => {
    expect(samplePaths(null)).toEqual([])
    expect(samplePaths('text')).toEqual([])
    expect(samplePaths([])).toEqual([])
  })
})
