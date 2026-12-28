import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '@/components/ui-kit/confirm-dialog'
import { useDeleteConnection } from '@/features/connections/mutations'

export type DisconnectTarget = {
  connectionId: string
  serviceId: string
  // The heading of the service card, which keeps the focus once it is done.
  headingId: string
  service: string
  account: string
}

type DisconnectDialogProps = {
  open: boolean
  // Kept while the dialog closes, so its text does not empty during the fade.
  target: DisconnectTarget | null
  onClose: () => void
  // The account's buttons left with it: the focus goes here.
  focusAfterDisconnect: () => void
}

export function DisconnectDialog({
  open,
  target,
  onClose,
  focusAfterDisconnect,
}: DisconnectDialogProps) {
  const { t } = useTranslation()
  const remove = useDeleteConnection()
  const disconnected = useRef(false)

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
        if (!target) return
        remove.mutate(target.connectionId, {
          onSuccess: () => {
            disconnected.current = true
          },
          onSettled: onClose,
        })
      }}
      onCloseAutoFocus={(event) => {
        if (!disconnected.current) return
        disconnected.current = false
        event.preventDefault()
        focusAfterDisconnect()
      }}
      isPending={remove.isPending}
      destructive
    />
  )
}
