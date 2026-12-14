import type { WorkflowSummary } from '@area/shared/api/types'
import { createColumnHelper, type TableOptions } from '@tanstack/react-table'
import type { TFunction } from 'i18next'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { DateTime } from '@/components/ui-kit/date-time'
import { TriggerName, WorkflowActions, WorkflowState } from '@/features/workflows/workflow-cells'
import type { Language } from '@/i18n'

const column = createColumnHelper<WorkflowSummary>()

type WorkflowColumnsOptions = {
  t: TFunction
  language: Language
  onDelete: (workflow: WorkflowSummary) => void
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
      cell: ({ getValue }) => <span className="font-medium">{getValue()}</span>,
    }),
    column.accessor('triggerType', {
      header: t('workflows.columns.trigger'),
      cell: ({ getValue }) => <TriggerName type={getValue()} />,
    }),
    column.accessor('enabled', {
      header: t('workflows.columns.state'),
      cell: ({ row }) => <WorkflowState workflow={row.original} />,
    }),
    column.accessor('version', { header: t('workflows.columns.version') }),
    column.accessor('updatedAt', {
      header: t('workflows.columns.updated'),
      cell: ({ getValue }) => <DateTime date={getValue()} language={language} />,
    }),
    column.display({
      id: 'actions',
      header: t('workflows.columns.actions'),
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
      <CardHeader>
        <CardTitle>{workflow.name}</CardTitle>
        <CardDescription>
          <TriggerName type={workflow.triggerType} />
        </CardDescription>
      </CardHeader>
      <CardContent className="flex flex-col gap-3">
        <WorkflowState workflow={workflow} />
        <p className="flex flex-wrap gap-x-3 text-muted-foreground">
          <span>{t('workflows.card.version', { version: workflow.version })}</span>
          <span>
            {t('workflows.card.updated')} <DateTime date={workflow.updatedAt} language={language} />
          </span>
        </p>
        <WorkflowActions workflow={workflow} onDelete={onDelete} labelled />
      </CardContent>
    </Card>
  )
}
