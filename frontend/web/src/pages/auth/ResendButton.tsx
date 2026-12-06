import { useMutation } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { rawAuthClient } from '../../api/raw'

// "Send the e-mail again". The server always answers 202, so the result says
// nothing about the account: the message stays neutral.
export function ResendButton({ email }: { email: string }) {
  const { t } = useTranslation()
  const resend = useMutation({
    mutationFn: async () => {
      const { response } = await rawAuthClient.POST('/api/v1/auth/verify-email/resend', {
        body: { email },
      })
      if (!response.ok) throw new Error(String(response.status))
    },
  })

  return (
    <>
      <button
        type="button"
        className="link-button"
        onClick={() => resend.mutate()}
        disabled={resend.isPending}
      >
        {t('auth.resend.button')}
      </button>
      <p role="status">
        {resend.isSuccess ? t('auth.resend.sent') : resend.isError ? t('errors.NETWORK') : ''}
      </p>
    </>
  )
}
