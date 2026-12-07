import { useTranslation } from 'react-i18next'
import { useResendVerification } from '../../api/auth'
import { Button } from '../../components/Button'

// "Send the e-mail again". The server always answers 202, so the result says
// nothing about the account: the message stays neutral.
export function ResendButton({ email }: { email: string }) {
  const { t } = useTranslation()
  const resend = useResendVerification()

  return (
    <div className="flex flex-col items-start gap-1">
      <Button variant="link" onClick={() => resend.mutate({ email })} disabled={resend.isPending}>
        {t('auth.resend.button')}
      </Button>
      <p role="status">
        {resend.isSuccess ? t('auth.resend.sent') : resend.isError ? t('errors.NETWORK') : ''}
      </p>
    </div>
  )
}
