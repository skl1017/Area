// The parts of a workflow row, shared by the table columns and the mobile card.
import type { WorkflowSummary } from '@area/shared/api/types'
import { Link } from '@tanstack/react-router'
import { cn } from 'cn'
import { DownloadIcon, FlaskConicalIcon, HistoryIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Switch } from '@/components/ui/switch'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { ServiceChip } from '@/components/ui-kit/service-chip'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import {
  useExportWorkflow,
  useSetWorkflowEnabled,
  useTestWorkflow,
} from '@/features/workflows/mutations'
import { useNodeLabel, useNodeService } from '@/hooks/use-node-labels'

export function TriggerName({ type }: { type: string }) {
  const label = useNodeLabel(type)
  return label === null ? <TextSkeleton lines={1} /> : label
}

function TriggerChip({ type }: { type: string }) {
  const service = useNodeService(type)
  if (service === null) return <Skeleton aria-hidden="true" className="size-10 rounded-xl" />
  return <ServiceChip serviceId={service.id} name={service.name} />
}

// The service tile, the name (a way into the builder) and what starts it.
export function WorkflowIdentity({ workflow }: { workflow: WorkflowSummary }) {
  const { t } = useTranslation()
  const paused = !workflow.enabled
  return (
    <div className="flex min-w-0 items-center gap-3.5">
      <span className={cn('transition-[filter] duration-300', paused && 'grayscale')}>
        <TriggerChip type={workflow.triggerType} />
      </span>
      <div className="flex min-w-0 flex-col gap-0.5">
        <Link
          to="/workflows/$workflowId"
          params={{ workflowId: workflow.id }}
          className={cn(
            'truncate text-base font-semibold tracking-tight underline-offset-4 hover:underline',
            paused && 'text-muted-foreground',
          )}
        >
          {workflow.name}
        </Link>
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted-foreground">
          <span>
            {t('workflows.startsWhen')}{' '}
            <span>
              <TriggerName type={workflow.triggerType} />
            </span>
          </span>
          {workflow.status === 'needs_update' && (
            <Badge variant="destructive">{t('workflows.state.needsUpdate')}</Badge>
          )}
        </span>
      </div>
    </div>
  )
}

// Enables or disables the workflow; the switch says in which state it is.
export function WorkflowState({ workflow }: { workflow: WorkflowSummary }) {
  const { t } = useTranslation()
  const setEnabled = useSetWorkflowEnabled()

  return (
    <div className="flex items-center gap-2">
      <Switch
        checked={workflow.enabled}
        disabled={setEnabled.isPending}
        onCheckedChange={(enabled) => setEnabled.mutate({ workflowId: workflow.id, enabled })}
        aria-label={t('workflows.enableSwitch', { name: workflow.name })}
      />
      {setEnabled.isPending && <PendingIcon />}
    </div>
  )
}

type WorkflowActionsProps = {
  workflow: WorkflowSummary
  // Asks for confirmation before deleting.
  onDelete: (workflow: WorkflowSummary) => void
  // Buttons with visible text (mobile card) instead of icons (table).
  labelled?: boolean
}

export function WorkflowActions({ workflow, onDelete, labelled = false }: WorkflowActionsProps) {
  const { t } = useTranslation()
  const test = useTestWorkflow()
  const exportTemplate = useExportWorkflow()
  const { id: workflowId, name } = workflow
  const variant = labelled ? 'outline' : 'ghost'
  const size = labelled ? 'sm' : 'icon-sm'
  const iconSlot = labelled ? 'inline-start' : undefined
  const testLabel = t('workflows.actions.testName', { name })
  const runsLabel = t('workflows.actions.runsName', { name })
  const editLabel = t('workflows.actions.editName', { name })
  const exportLabel = t('workflows.actions.exportName', { name })
  const deleteLabel = t('workflows.actions.deleteName', { name })

  return (
    <div
      className={cn(
        'flex flex-wrap gap-1',
        !labelled &&
          'justify-end text-muted-foreground transition-colors duration-200 group-hover/row:text-foreground group-focus-within/row:text-foreground',
      )}
    >
      <Button
        variant={variant}
        size={size}
        aria-label={testLabel}
        title={testLabel}
        disabled={test.isPending}
        onClick={() => test.mutate(workflowId)}
      >
        {test.isPending ? (
          <PendingIcon />
        ) : (
          <FlaskConicalIcon data-icon={iconSlot} aria-hidden="true" />
        )}
        {labelled && t('workflows.actions.test')}
      </Button>
      <Button asChild variant={variant} size={size}>
        <Link to="/runs" search={{ workflowId }} aria-label={runsLabel} title={runsLabel}>
          <HistoryIcon data-icon={iconSlot} aria-hidden="true" />
          {labelled && t('workflows.actions.runs')}
        </Link>
      </Button>
      <Button asChild variant={variant} size={size}>
        <Link
          to="/workflows/$workflowId"
          params={{ workflowId }}
          aria-label={editLabel}
          title={editLabel}
        >
          <PencilIcon data-icon={iconSlot} aria-hidden="true" />
          {labelled && t('actions.edit')}
        </Link>
      </Button>
      <Button
        variant={variant}
        size={size}
        aria-label={exportLabel}
        title={exportLabel}
        disabled={exportTemplate.isPending}
        onClick={() => exportTemplate.mutate({ workflowId, name })}
      >
        {exportTemplate.isPending ? (
          <PendingIcon />
        ) : (
          <DownloadIcon data-icon={iconSlot} aria-hidden="true" />
        )}
        {labelled && t('workflows.actions.export')}
      </Button>
      <Button
        variant={variant}
        size={size}
        aria-label={deleteLabel}
        title={deleteLabel}
        onClick={() => onDelete(workflow)}
        className="hover:bg-destructive-soft hover:text-destructive"
      >
        <Trash2Icon data-icon={iconSlot} aria-hidden="true" />
        {labelled && t('actions.delete')}
      </Button>
    </div>
  )
}
