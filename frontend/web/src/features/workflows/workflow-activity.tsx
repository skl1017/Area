// What a workflow did lately, from its latest runs (GET /runs?workflowId):
// the 14-day dot calendar and its last run. Both read the same query, so a
// row asks once. A workflow with more than RECENT_RUNS runs in two weeks
// shows its latest RECENT_RUNS only.
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { runListQuery } from '@/api/runs'
import { RelativeTime } from '@/components/ui-kit/relative-time'
import { RunCalendar } from '@/components/ui-kit/run-calendar'
import { CalendarSkeleton, TextSkeleton } from '@/components/ui-kit/skeletons'
import { StatusDot } from '@/components/ui-kit/status-badge'
import type { Language } from '@/i18n'
import { runDays } from '@/lib/run-days'

export const CALENDAR_DAYS = 14
const RECENT_RUNS = 100

function useRecentRuns(workflowId: string) {
  return useQuery(runListQuery({ workflowId, limit: RECENT_RUNS }))
}

export function WorkflowCalendar({
  workflowId,
  language,
}: {
  workflowId: string
  language: Language
}) {
  const { t } = useTranslation()
  const runs = useRecentRuns(workflowId)
  const days = useMemo(
    () => runDays(runs.data?.items ?? [], new Date(), CALENDAR_DAYS),
    [runs.data],
  )
  if (runs.isPending) return <CalendarSkeleton days={CALENDAR_DAYS} />
  if (runs.isError && !runs.data) {
    return <span className="text-sm text-muted-foreground">{t('runCalendar.unavailable')}</span>
  }
  return <RunCalendar days={days} language={language} />
}

export function WorkflowLastRun({
  workflowId,
  language,
}: {
  workflowId: string
  language: Language
}) {
  const { t } = useTranslation()
  const runs = useRecentRuns(workflowId)
  if (runs.isPending) return <TextSkeleton lines={2} />
  const last = runs.data?.items[0]
  if (!last) {
    return (
      <span className="text-sm text-muted-foreground">
        {runs.isError ? t('runCalendar.unavailable') : t('workflows.lastRun.never')}
      </span>
    )
  }
  return (
    <Link
      to="/runs/$runId"
      params={{ runId: last.id }}
      className="group/last flex flex-col gap-0.5 rounded-lg text-sm"
    >
      <span className="flex items-center gap-2 font-semibold">
        <StatusDot status={last.status} />
        <span className="underline-offset-4 group-hover/last:underline">
          {t(`status.${last.status}`)}
        </span>
      </span>
      <span className="pl-4 text-muted-foreground">
        <RelativeTime date={last.createdAt} language={language} />
      </span>
    </Link>
  )
}
