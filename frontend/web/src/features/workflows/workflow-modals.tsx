import type { WorkflowSummary } from '@area/shared/api/types'
import { useRef } from 'react'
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
  // The deleted row took its delete button with it: the focus goes here.
  focusAfterDelete: () => void
}

export function WorkflowModals({ deletion, onClose, focusAfterDelete }: WorkflowModalsProps) {
  const { t } = useTranslation()
  const remove = useDeleteWorkflow()
  const deleted = useRef(false)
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
        if (!workflow) return
        remove.mutate(workflow.id, {
          onSuccess: () => {
            deleted.current = true
            onClose()
          },
        })
      }}
      onCloseAutoFocus={(event) => {
        if (!deleted.current) return
        deleted.current = false
        event.preventDefault()
        focusAfterDelete()
      }}
      isPending={remove.isPending}
      destructive
    />
  )
}
