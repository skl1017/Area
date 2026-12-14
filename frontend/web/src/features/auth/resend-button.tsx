import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { useResendVerification } from '@/features/auth/mutations'
import { apiErrorMessage } from '@/lib/api-error'

// "Send the e-mail again". The server always answers 202, so the result says
// nothing about the account: the message stays neutral.
export function ResendButton({ email }: { email: string }) {
  const { t } = useTranslation()
  const resend = useResendVerification()

  return (
    <div className="flex flex-col items-start gap-1">
      <Button variant="link" onClick={() => resend.mutate({ email })} disabled={resend.isPending}>
        {resend.isPending && <PendingIcon />}
        {t('auth.resend.button')}
      </Button>
      <p role="status">
        {resend.isSuccess
          ? t('auth.resend.sent')
          : resend.isError
            ? apiErrorMessage(t, resend.error)
            : ''}
      </p>
    </div>
  )
}
