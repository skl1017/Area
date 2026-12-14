// Groups runs into the last N calendar days (local time), oldest first, for
// the dot calendars of workflows and runs. Pure: the caller passes `now`.

export type DayRuns = {
  // Local midnight of the day.
  day: Date
  count: number
  failed: number
  // A run of that day is still queued or running.
  active: number
}

type RunLike = { status: string; createdAt: string }

const FAILED = new Set(['failed'])
const ACTIVE = new Set(['queued', 'running'])

function startOfDay(date: Date): Date {
  return new Date(date.getFullYear(), date.getMonth(), date.getDate())
}

export function runDays(runs: readonly RunLike[], now: Date, days: number): DayRuns[] {
  const today = startOfDay(now)
  const result: DayRuns[] = Array.from({ length: days }, (_, index) => ({
    day: new Date(today.getFullYear(), today.getMonth(), today.getDate() - (days - 1 - index)),
    count: 0,
    failed: 0,
    active: 0,
  }))
  const first = result[0]?.day.getTime() ?? today.getTime()
  for (const run of runs) {
    const created = new Date(run.createdAt)
    if (Number.isNaN(created.getTime())) continue
    const start = startOfDay(created).getTime()
    if (start < first || start > today.getTime()) continue
    const slot = result.find((entry) => entry.day.getTime() === start)
    if (!slot) continue
    slot.count += 1
    if (FAILED.has(run.status)) slot.failed += 1
    if (ACTIVE.has(run.status)) slot.active += 1
  }
  return result
}

// The one size ramp of every run dot in the app: 0, 1, 2-3, 4-7, 8-15, 16+.
export function dotStep(count: number): 0 | 1 | 2 | 3 | 4 | 5 {
  if (count <= 0) return 0
  if (count === 1) return 1
  if (count <= 3) return 2
  if (count <= 7) return 3
  if (count <= 15) return 4
  return 5
}
