import { describe, expect, it } from 'vitest'
import {
  formatDateTime,
  formatDuration,
  formatJson,
  runModeKey,
  runStatusKey,
  stepStatusKey,
  uniqueById,
} from './format'

describe('formatDuration', () => {
  it('uses milliseconds, then seconds, then minutes', () => {
    expect(formatDuration(850, 'en')).toBe('850 ms')
    expect(formatDuration(4_200, 'en')).toBe('4.2 s')
    expect(formatDuration(125_900, 'en')).toBe('2 min 5 s')
  })

  it('is null until the run or the step has ended', () => {
    expect(formatDuration(null, 'en')).toBeNull()
  })
})

describe('formatDateTime', () => {
  it('is null without a date, and a non-empty text with one', () => {
    expect(formatDateTime(null, 'fr')).toBeNull()
    expect(formatDateTime('2026-12-14T10:00:00Z', 'fr')).toMatch(/2026/)
  })
})

describe('status keys', () => {
  it('name the translation of each status', () => {
    expect(runStatusKey('queued')).toBe('runs.status.queued')
    expect(stepStatusKey('skipped')).toBe('runs.stepStatus.skipped')
    expect(runModeKey('live')).toBe('runs.mode.live')
  })
})

describe('uniqueById', () => {
  it('keeps the first occurrence of each run, in order', () => {
    const items = [
      { id: 'a', n: 1 },
      { id: 'b', n: 2 },
      { id: 'a', n: 3 },
    ]

    expect(uniqueById(items)).toEqual([
      { id: 'a', n: 1 },
      { id: 'b', n: 2 },
    ])
  })
})

describe('formatJson', () => {
  it('indents the stored value', () => {
    expect(formatJson([{ a: 1 }])).toBe('[\n  {\n    "a": 1\n  }\n]')
  })
})
