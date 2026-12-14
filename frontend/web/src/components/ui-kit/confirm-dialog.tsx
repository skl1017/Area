import { useTranslation } from 'react-i18next'
import {
  AlertDialog,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { useReturnFocus } from '@/hooks/use-return-focus'

type ConfirmDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  title: string
  description: string
  confirmLabel: string
  // Runs the mutation; the caller closes the dialog in its onSuccess.
  onConfirm: () => void
  // The mutation is in flight: the buttons are locked, the dialog stays open.
  isPending?: boolean
  // Deleting, disconnecting…: the confirm button is red.
  destructive?: boolean
  // By default the focus goes back to the button that opened the dialog; call
  // `event.preventDefault()` to send it elsewhere when that button is gone.
  onCloseAutoFocus?: (event: Event) => void
}

// Asks before an action that cannot be undone.
export function ConfirmDialog({
  open,
  onOpenChange,
  title,
  description,
  confirmLabel,
  onConfirm,
  isPending = false,
  destructive = false,
  onCloseAutoFocus,
}: ConfirmDialogProps) {
  const { t } = useTranslation()
  const returnFocus = useReturnFocus(onCloseAutoFocus)

  return (
    <AlertDialog
      open={open}
      onOpenChange={(next) => {
        // Escape and outside clicks wait for the mutation to settle.
        if (!isPending) onOpenChange(next)
      }}
    >
      <AlertDialogContent {...returnFocus}>
        <AlertDialogHeader>
          <AlertDialogTitle>{title}</AlertDialogTitle>
          <AlertDialogDescription>{description}</AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel disabled={isPending}>{t('actions.cancel')}</AlertDialogCancel>
          <Button
            variant={destructive ? 'destructive' : 'default'}
            disabled={isPending}
            onClick={onConfirm}
          >
            {isPending && <PendingIcon />}
            {confirmLabel}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
