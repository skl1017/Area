import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { FieldSeparator } from '@/components/ui/field'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { useStartGoogleLogin } from '@/features/auth/mutations'
import { apiErrorMessage } from '@/lib/api-error'

function focusElement(element: HTMLElement | null): void {
  element?.focus()
}

// "Continue with Google", under the login and registration forms.
export function GoogleLoginButton({ next }: { next: string }) {
  const { t } = useTranslation()
  const start = useStartGoogleLogin()

  return (
    <div className="flex flex-col gap-4">
      <FieldSeparator>{t('auth.oidc.or')}</FieldSeparator>
      {start.isError && <FormAlert ref={focusElement} message={apiErrorMessage(t, start.error)} />}
      <Button variant="outline" disabled={start.isPending} onClick={() => start.mutate(next)}>
        {start.isPending && <PendingIcon />}
        {t('auth.oidc.google')}
      </Button>
    </div>
  )
}
