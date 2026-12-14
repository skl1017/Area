import { CircleAlertIcon } from 'lucide-react'
import type { Ref } from 'react'
import { Alert, AlertTitle } from '@/components/ui/alert'

type FormAlertProps = {
  // Empty: nothing shows, but the live region stays in the page so that a
  // message added later is announced.
  message?: string
  // Focus it after a failed submit (tabIndex -1).
  ref?: Ref<HTMLDivElement>
}

// The error of a whole form or page action, announced and focusable.
export function FormAlert({ message, ref }: FormAlertProps) {
  return (
    <div ref={ref} tabIndex={-1} role="alert">
      {message && (
        <Alert variant="destructive" role="none">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{message}</AlertTitle>
        </Alert>
      )}
    </div>
  )
}
