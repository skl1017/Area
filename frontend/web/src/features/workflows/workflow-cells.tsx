// The parts of a workflow row, shared by the table columns and the mobile card.
import type { WorkflowSummary } from '@area/shared/api/types'
import { Link } from '@tanstack/react-router'
import { FlaskConicalIcon, HistoryIcon, PencilIcon, Trash2Icon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Switch } from '@/components/ui/switch'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import { useSetWorkflowEnabled, useTestWorkflow } from '@/features/workflows/mutations'
import { useNodeLabel } from '@/hooks/use-node-labels'

export function TriggerName({ type }: { type: string }) {
  const label = useNodeLabel(type)
  return label === null ? <TextSkeleton lines={1} /> : label
}

// Enables or disables the workflow, and says in which state it is.
export function WorkflowState({ workflow }: { workflow: WorkflowSummary }) {
  const { t } = useTranslation()
  const setEnabled = useSetWorkflowEnabled()

  return (
    <div className="flex flex-wrap items-center gap-2">
      <Switch
        checked={workflow.enabled}
        disabled={setEnabled.isPending}
        onCheckedChange={(enabled) => setEnabled.mutate({ workflowId: workflow.id, enabled })}
        aria-label={t('workflows.enableSwitch', { name: workflow.name })}
      />
      <span>{workflow.enabled ? t('workflows.state.enabled') : t('workflows.state.disabled')}</span>
      {setEnabled.isPending && <PendingIcon />}
      {workflow.status === 'needs_update' && (
        <Badge variant="destructive">{t('workflows.state.needsUpdate')}</Badge>
      )}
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
  const { id: workflowId, name } = workflow
  const variant = labelled ? 'outline' : 'ghost'
  const size = labelled ? 'sm' : 'icon-sm'
  const iconSlot = labelled ? 'inline-start' : undefined
  const testLabel = t('workflows.actions.testName', { name })
  const runsLabel = t('workflows.actions.runsName', { name })
  const editLabel = t('workflows.actions.editName', { name })
  const deleteLabel = t('workflows.actions.deleteName', { name })

  return (
    <div className="flex flex-wrap gap-2">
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
        aria-label={deleteLabel}
        title={deleteLabel}
        onClick={() => onDelete(workflow)}
      >
        <Trash2Icon data-icon={iconSlot} aria-hidden="true" />
        {labelled && t('actions.delete')}
      </Button>
    </div>
  )
}
