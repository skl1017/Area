import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { verifyEmailQuery } from '@/api/auth'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import { TextLink } from '@/components/ui-kit/text-link'
import { apiErrorMessage } from '@/lib/api-error'

// Target of the link in the confirmation e-mail: /verify-email?token=…
export function VerifyEmail({ token }: { token: string | undefined }) {
  const { t } = useTranslation()
  const verification = useQuery({ ...verifyEmailQuery(token ?? ''), enabled: Boolean(token) })

  if (token && verification.isPending) return <TextSkeleton lines={2} />

  if (verification.isSuccess) {
    return (
      <>
        <p role="status">{t('auth.verify.done')}</p>
        <TextLink to="/login">{t('auth.login.link')}</TextLink>
      </>
    )
  }

  return (
    <>
      <FormAlert
        message={
          verification.error ? apiErrorMessage(t, verification.error) : t('errors.INVALID_TOKEN')
        }
      />
      <p>{t('auth.verify.retryHint')}</p>
      <TextLink to="/login">{t('auth.login.link')}</TextLink>
    </>
  )
}
