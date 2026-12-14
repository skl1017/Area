// The sowing calendar: one column per day, one dot per day whose size is the
// number of runs (one fixed ramp, lib/run-days.ts), tomato when a run of the
// day failed, sun with an ink ring while one is still running. Read as one
// image by screen readers, through a summary sentence.
import { cn } from 'cn'
import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import type { Language } from '@/i18n'
import { type DayRuns, dotStep } from '@/lib/run-days'

const SIZES = ['size-1', 'size-2', 'size-2.75', 'size-3.5', 'size-4.25', 'size-5'] as const

function dayTone(day: DayRuns): string {
  if (day.count === 0) return 'bg-border'
  if (day.active > 0) return 'bg-running ring-2 ring-foreground animate-pulse-ring'
  if (day.failed > 0) return 'bg-destructive'
  return 'bg-success'
}

function dayFormat(language: Language) {
  return new Intl.DateTimeFormat(language, { weekday: 'long', day: 'numeric', month: 'long' })
}

type RunCalendarProps = {
  days: readonly DayRuns[]
  language: Language
  className?: string
}

export function RunCalendar({ days, language, className }: RunCalendarProps) {
  const { t } = useTranslation()
  const total = days.reduce((sum, day) => sum + day.count, 0)
  const failed = days.reduce((sum, day) => sum + day.failed, 0)
  const format = dayFormat(language)
  const summary =
    failed > 0
      ? t('runCalendar.summaryFailed', { count: total, days: days.length, failed })
      : t('runCalendar.summary', { count: total, days: days.length })

  return (
    <div
      role="img"
      aria-label={summary}
      className={cn('grid h-7 grid-flow-col auto-cols-fr items-center', className)}
    >
      {days.map((day, index) => {
        const step = dotStep(day.count)
        const title = [
          format.format(day.day),
          t('runCalendar.day', { count: day.count }),
          day.failed > 0 ? t('runCalendar.dayFailed', { count: day.failed }) : null,
        ]
          .filter(Boolean)
          .join(' · ')
        return (
          <span key={day.day.getTime()} title={title} className="grid place-items-center">
            <span
              style={{ animationDelay: `${index * 22}ms` } satisfies CSSProperties}
              className={cn('block animate-sprout rounded-full', SIZES[step], dayTone(day))}
            />
          </span>
        )
      })}
    </div>
  )
}

// The day initials above a column of calendars; today is set in ink.
export function RunCalendarDays({
  days,
  language,
  className,
}: {
  days: readonly DayRuns[]
  language: Language
  className?: string
}) {
  const narrow = new Intl.DateTimeFormat(language, { weekday: 'narrow' })
  const last = days.length - 1
  return (
    <span aria-hidden="true" className={cn('grid grid-flow-col auto-cols-fr', className)}>
      {days.map((day, index) => (
        <span
          key={day.day.getTime()}
          className={cn(
            'text-center text-[0.6875rem] font-medium text-muted-foreground uppercase',
            index === last && 'font-extrabold text-foreground',
          )}
        >
          {narrow.format(day.day)}
        </span>
      ))}
    </span>
  )
}

// What the dots mean, under a calendar or a column of them.
export function RunCalendarLegend() {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-muted-foreground">
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="flex items-center gap-1">
          <span className="size-1.5 rounded-full bg-success" />
          <span className="size-2.5 rounded-full bg-success" />
          <span className="size-3.5 rounded-full bg-success" />
        </span>
        {t('runCalendar.legendVolume')}
      </li>
      <li className="flex items-center gap-2">
        <span aria-hidden="true" className="size-2.5 rounded-full bg-destructive" />
        {t('runCalendar.legendFailed')}
      </li>
      <li className="flex items-center gap-2">
        <span
          aria-hidden="true"
          className="size-2.5 rounded-full bg-running ring-2 ring-foreground"
        />
        {t('runCalendar.legendRunning')}
      </li>
    </ul>
  )
}
