import type { WorkflowSummary } from '@area/shared/api/types'
import { createColumnHelper, type TableOptions } from '@tanstack/react-table'
import type { TFunction } from 'i18next'
import { Card, CardContent } from '@/components/ui/card'
import { DateTime } from '@/components/ui-kit/date-time'
import { RunCalendarDays } from '@/components/ui-kit/run-calendar'
import {
  CALENDAR_DAYS,
  WorkflowCalendar,
  WorkflowLastRun,
} from '@/features/workflows/workflow-activity'
import {
  WorkflowActions,
  WorkflowIdentity,
  WorkflowState,
} from '@/features/workflows/workflow-cells'
import type { Language } from '@/i18n'
import { runDays } from '@/lib/run-days'

const column = createColumnHelper<WorkflowSummary>()

type WorkflowColumnsOptions = {
  t: TFunction
  language: Language
  onDelete: (workflow: WorkflowSummary) => void
}

// The day initials of the calendar column: the window ends today.
function ActivityHeader({ t, language }: { t: TFunction; language: Language }) {
  return (
    <span className="flex w-80 flex-col gap-1">
      <span className="sr-only">{t('workflows.columns.activity')}</span>
      <RunCalendarDays days={runDays([], new Date(), CALENDAR_DAYS)} language={language} />
    </span>
  )
}

// GET /workflows takes `limit` and `cursor` only: no column sorts or filters.
export function createWorkflowColumns({
  t,
  language,
  onDelete,
}: WorkflowColumnsOptions): TableOptions<WorkflowSummary>['columns'] {
  return [
    column.accessor('name', {
      header: t('workflows.columns.name'),
      cell: ({ row }) => <WorkflowIdentity workflow={row.original} />,
    }),
    column.display({
      id: 'activity',
      header: () => <ActivityHeader t={t} language={language} />,
      cell: ({ row }) => (
        <div className="w-80">
          <WorkflowCalendar workflowId={row.original.id} language={language} />
        </div>
      ),
    }),
    column.display({
      id: 'lastRun',
      header: t('workflows.columns.lastRun'),
      cell: ({ row }) => <WorkflowLastRun workflowId={row.original.id} language={language} />,
    }),
    column.accessor('enabled', {
      header: t('workflows.columns.state'),
      cell: ({ row }) => <WorkflowState workflow={row.original} />,
    }),
    column.display({
      id: 'actions',
      header: () => <span className="sr-only">{t('workflows.columns.actions')}</span>,
      cell: ({ row }) => <WorkflowActions workflow={row.original} onDelete={onDelete} />,
    }),
  ]
}

type WorkflowMobileCardProps = {
  workflow: WorkflowSummary
  language: Language
  onDelete: (workflow: WorkflowSummary) => void
  t: TFunction
}

export function WorkflowMobileCard({ workflow, language, onDelete, t }: WorkflowMobileCardProps) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <WorkflowIdentity workflow={workflow} />
          <WorkflowState workflow={workflow} />
        </div>
        <div className="flex flex-col gap-1">
          <RunCalendarDays days={runDays([], new Date(), CALENDAR_DAYS)} language={language} />
          <WorkflowCalendar workflowId={workflow.id} language={language} />
        </div>
        <div className="flex items-end justify-between gap-3">
          <WorkflowLastRun workflowId={workflow.id} language={language} />
          <p className="flex flex-col items-end text-right text-sm text-muted-foreground">
            <span>{t('workflows.card.version', { version: workflow.version })}</span>
            <span>
              {t('workflows.card.updated')}{' '}
              <DateTime date={workflow.updatedAt} language={language} />
            </span>
          </p>
        </div>
        <WorkflowActions workflow={workflow} onDelete={onDelete} labelled />
      </CardContent>
    </Card>
  )
}
