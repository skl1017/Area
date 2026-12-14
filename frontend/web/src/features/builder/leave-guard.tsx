import { useBlocker } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { ConfirmDialog } from '@/components/ui-kit/confirm-dialog'

// Asks before leaving the builder with changes not saved, inside the app
// (confirm dialog) and when closing or reloading the tab (browser prompt).
export function LeaveGuard({ hasChanges }: { hasChanges: () => boolean }) {
  const { t } = useTranslation()
  const { status, proceed, reset } = useBlocker({
    shouldBlockFn: hasChanges,
    enableBeforeUnload: hasChanges,
    withResolver: true,
  })

  return (
    <ConfirmDialog
      open={status === 'blocked'}
      onOpenChange={(open) => {
        if (!open) reset?.()
      }}
      title={t('builder.leave.title')}
      description={t('builder.leave.description')}
      confirmLabel={t('builder.leave.confirm')}
      onConfirm={() => proceed?.()}
      destructive
    />
  )
}
