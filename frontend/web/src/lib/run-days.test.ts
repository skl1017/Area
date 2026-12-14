import { describe, expect, it } from 'vitest'
import { dotStep, runDays } from '@/lib/run-days'

const NOW = new Date(2026, 11, 14, 15, 0)

function at(day: number, hour: number): string {
  return new Date(2026, 11, day, hour).toISOString()
}

describe('runDays', () => {
  it('counts runs per local day, oldest day first', () => {
    const days = runDays(
      [
        { status: 'succeeded', createdAt: at(14, 9) },
        { status: 'failed', createdAt: at(14, 10) },
        { status: 'running', createdAt: at(13, 23) },
        { status: 'succeeded', createdAt: at(1, 12) },
      ],
      NOW,
      14,
    )
    expect(days).toHaveLength(14)
    expect(days[0]?.day).toEqual(new Date(2026, 11, 1))
    expect(days[0]).toMatchObject({ count: 1, failed: 0, active: 0 })
    expect(days[12]).toMatchObject({ count: 1, failed: 0, active: 1 })
    expect(days[13]).toMatchObject({ count: 2, failed: 1, active: 0 })
  })

  it('leaves out runs older than the window or in the future', () => {
    const days = runDays(
      [
        { status: 'succeeded', createdAt: at(30 - 30, 12) },
        { status: 'succeeded', createdAt: at(15, 12) },
        { status: 'succeeded', createdAt: 'not a date' },
      ],
      NOW,
      14,
    )
    expect(days.every((day) => day.count === 0)).toBe(true)
  })
})

describe('dotStep', () => {
  it('maps counts onto the fixed ramp', () => {
    expect([0, 1, 2, 3, 4, 7, 8, 15, 16, 90].map(dotStep)).toEqual([0, 1, 2, 2, 3, 3, 4, 4, 5, 5])
  })
})
