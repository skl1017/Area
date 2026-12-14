import { XIcon } from 'lucide-react'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import {
  Drawer,
  DrawerContent,
  DrawerDescription,
  DrawerFooter,
  DrawerHeader,
  DrawerTitle,
} from '@/components/ui/drawer'
import { useIsDesktop } from '@/hooks/use-media-query'
import { useReturnFocus } from '@/hooks/use-return-focus'

type ResponsiveModalProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  // Always the real title, even while the body is a skeleton.
  title: string
  description?: string
  children: ReactNode
  // Buttons (cancel, submit…), at the bottom.
  footer?: ReactNode
}

// A dialog from `md`, a bottom drawer below. Opens at once: a body waiting
// for data renders a skeleton (.claude/rules/loading-states.md).
export function ResponsiveModal({
  open,
  onOpenChange,
  title,
  description,
  children,
  footer,
}: ResponsiveModalProps) {
  const { t } = useTranslation()
  const desktop = useIsDesktop()
  const returnFocus = useReturnFocus()
  // Without a description, Radix expects aria-describedby to be unset.
  const describedBy = description ? {} : { 'aria-describedby': undefined }

  if (desktop) {
    return (
      <Dialog open={open} onOpenChange={onOpenChange}>
        <DialogContent
          showCloseButton={false}
          className="sm:max-w-lg"
          {...describedBy}
          {...returnFocus}
        >
          <DialogHeader>
            <DialogTitle>{title}</DialogTitle>
            {description && <DialogDescription>{description}</DialogDescription>}
          </DialogHeader>
          <DialogClose asChild>
            <Button
              variant="ghost"
              size="icon-sm"
              className="absolute top-2 right-2"
              aria-label={t('actions.close')}
            >
              <XIcon aria-hidden="true" />
            </Button>
          </DialogClose>
          {children}
          {footer && <DialogFooter>{footer}</DialogFooter>}
        </DialogContent>
      </Dialog>
    )
  }

  return (
    <Drawer open={open} onOpenChange={onOpenChange}>
      <DrawerContent {...describedBy} {...returnFocus}>
        <DrawerHeader>
          <DrawerTitle>{title}</DrawerTitle>
          {description && <DrawerDescription>{description}</DrawerDescription>}
        </DrawerHeader>
        <div className="overflow-y-auto px-4">{children}</div>
        {footer && <DrawerFooter>{footer}</DrawerFooter>}
      </DrawerContent>
    </Drawer>
  )
}
