// Pure formatting of runs and steps, outside React: the screens only display it.
import type { RunMode, RunStatus, StepStatus } from '@area/shared/api/types'

export function runStatusKey(status: RunStatus) {
  return `runs.status.${status}` as const
}

export function stepStatusKey(status: StepStatus) {
  return `runs.stepStatus.${status}` as const
}

export function runModeKey(mode: RunMode) {
  return `runs.mode.${mode}` as const
}

// "850 ms", "4,2 s" or "2 min 5 s". Null when the run or the step has not ended.
export function formatDuration(ms: number | null, language: string): string | null {
  if (ms === null) return null
  if (ms < 1_000) return `${ms} ms`
  const seconds = ms / 1_000
  if (seconds < 60) {
    const value = new Intl.NumberFormat(language, { maximumFractionDigits: 1 }).format(seconds)
    return `${value} s`
  }
  const wholeSeconds = Math.floor(seconds)
  return `${Math.floor(wholeSeconds / 60)} min ${wholeSeconds % 60} s`
}

export function formatDateTime(iso: string | null, language: string): string | null {
  if (iso === null) return null
  const format = new Intl.DateTimeFormat(language, {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
  return format.format(new Date(iso))
}

// Several pages can show the same run (a late run.queued moves it back in time):
// the first occurrence wins, so the order of the pages is kept.
export function uniqueById<T extends { id: string }>(items: readonly T[]): T[] {
  const seen = new Set<string>()
  return items.filter((item) => {
    if (seen.has(item.id)) return false
    seen.add(item.id)
    return true
  })
}

// Entries and outputs of a step, shown as they were stored.
export function formatJson(value: unknown): string {
  return JSON.stringify(value, null, 2)
}
