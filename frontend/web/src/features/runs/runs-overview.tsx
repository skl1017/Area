// The runs page's calendar: every run of the last 14 days (or of one
// workflow), from the latest RECENT_RUNS, with what the dots mean.
import { useQuery } from '@tanstack/react-query'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { runListQuery } from '@/api/runs'
import { RunCalendar, RunCalendarDays, RunCalendarLegend } from '@/components/ui-kit/run-calendar'
import { CalendarSkeleton } from '@/components/ui-kit/skeletons'
import { currentLanguage } from '@/i18n'
import { runDays } from '@/lib/run-days'

const DAYS = 14
const RECENT_RUNS = 100

export function RunsOverview({ workflowId }: { workflowId?: string }) {
  const { t } = useTranslation()
  const language = currentLanguage()
  const runs = useQuery(runListQuery({ workflowId, limit: RECENT_RUNS }))
  const days = useMemo(() => runDays(runs.data?.items ?? [], new Date(), DAYS), [runs.data])
  const total = days.reduce((sum, day) => sum + day.count, 0)
  const failed = days.reduce((sum, day) => sum + day.failed, 0)

  if (runs.isError && !runs.data) return null
  return (
    <section
      aria-label={t('runCalendar.window', { days: DAYS })}
      className="grid gap-6 rounded-2xl bg-card p-6 shadow-sheet md:grid-cols-[12rem_minmax(0,1fr)] md:items-center"
    >
      <div className="flex flex-col gap-1">
        <p className="text-sm text-muted-foreground">{t('runCalendar.window', { days: DAYS })}</p>
        <p className="text-4xl font-extrabold tracking-tight tabular-nums">
          {runs.isPending ? '–' : total}
        </p>
        <p className="text-sm text-muted-foreground">
          {failed > 0 ? (
            <span className="font-semibold text-destructive">
              {t('runCalendar.dayFailed', { count: failed })}
            </span>
          ) : (
            t('runs.overview.allGood')
          )}
        </p>
      </div>
      <div className="flex min-w-0 flex-col gap-3">
        <RunCalendarDays days={days} language={language} />
        {runs.isPending ? (
          <CalendarSkeleton days={DAYS} />
        ) : (
          <RunCalendar days={days} language={language} className="h-9" />
        )}
        <RunCalendarLegend />
      </div>
    </section>
  )
}
