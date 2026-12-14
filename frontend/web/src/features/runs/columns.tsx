import type { RunSummary } from '@area/shared/api/types'
import { createColumnHelper, type TableOptions } from '@tanstack/react-table'
import type { TFunction } from 'i18next'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { StatusBadge } from '@/components/ui-kit/status-badge'
import { Duration, ModeLabel, RunLink, WorkflowName } from '@/features/runs/run-cells'
import type { Language } from '@/i18n'

const column = createColumnHelper<RunSummary>()

// GET /runs sorts by date only; the workflow filter comes from the workflows page.
export function createRunColumns({
  t,
  language,
}: {
  t: TFunction
  language: Language
}): TableOptions<RunSummary>['columns'] {
  return [
    column.accessor('createdAt', {
      header: t('runs.columns.date'),
      cell: ({ row }) => <RunLink run={row.original} language={language} />,
    }),
    column.accessor('workflowId', {
      header: t('runs.columns.workflow'),
      cell: ({ getValue }) => <WorkflowName workflowId={getValue()} />,
    }),
    column.accessor('status', {
      header: t('runs.columns.status'),
      cell: ({ getValue }) => <StatusBadge status={getValue()} />,
    }),
    column.accessor('mode', {
      header: t('runs.columns.mode'),
      cell: ({ getValue }) => <ModeLabel mode={getValue()} />,
    }),
    column.accessor('durationMs', {
      header: t('runs.columns.duration'),
      cell: ({ getValue }) => <Duration ms={getValue()} />,
    }),
  ]
}

export function RunMobileCard({ run, language }: { run: RunSummary; language: Language }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <RunLink run={run} language={language} />
        </CardTitle>
        <CardDescription>
          <WorkflowName workflowId={run.workflowId} />
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-wrap items-center gap-3 text-muted-foreground">
        <StatusBadge status={run.status} />
        <span>
          <ModeLabel mode={run.mode} /> · <Duration ms={run.durationMs} />
        </span>
      </CardContent>
    </Card>
  )
}
