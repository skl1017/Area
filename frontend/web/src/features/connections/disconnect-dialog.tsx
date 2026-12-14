import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '@/components/ui-kit/confirm-dialog'
import { useDeleteConnection } from '@/features/connections/mutations'

export type DisconnectTarget = {
  connectionId: string
  service: string
  account: string
}

type DisconnectDialogProps = {
  open: boolean
  // Kept while the dialog closes, so its text does not empty during the fade.
  target: DisconnectTarget | null
  onClose: () => void
}

export function DisconnectDialog({ open, target, onClose }: DisconnectDialogProps) {
  const { t } = useTranslation()
  const remove = useDeleteConnection()

  return (
    <ConfirmDialog
      open={open}
      onOpenChange={(next) => {
        if (!next) onClose()
      }}
      title={t('connections.confirmDisconnect.title')}
      description={t('connections.confirmDisconnect.description', {
        service: target?.service,
        account: target?.account,
      })}
      confirmLabel={t('connections.disconnect')}
      onConfirm={() => {
        if (target) remove.mutate(target.connectionId, { onSettled: onClose })
      }}
      isPending={remove.isPending}
      destructive
    />
  )
}
