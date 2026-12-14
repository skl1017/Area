import type { WorkflowSummary } from '@area/shared/api/types'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '@/components/ui-kit/confirm-dialog'
import { useDeleteWorkflow } from '@/features/workflows/mutations'

export type WorkflowDeletion = {
  // Kept while the dialog closes, so its text does not change on the way out.
  workflow?: WorkflowSummary
  open: boolean
}

type WorkflowModalsProps = {
  deletion: WorkflowDeletion
  onClose: () => void
}

export function WorkflowModals({ deletion, onClose }: WorkflowModalsProps) {
  const { t } = useTranslation()
  const remove = useDeleteWorkflow()
  const { workflow, open } = deletion

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t('workflows.delete.title')}
      description={t('workflows.delete.description', { name: workflow?.name ?? '' })}
      confirmLabel={t('actions.delete')}
      onConfirm={() => {
        if (workflow) remove.mutate(workflow.id, { onSuccess: onClose })
      }}
      isPending={remove.isPending}
      destructive
    />
  )
}
