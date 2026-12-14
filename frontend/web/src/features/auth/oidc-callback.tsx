import { useQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { PageHeader } from '@/components/ui-kit/page-header'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import { TextLink } from '@/components/ui-kit/text-link'
import { type OidcCallbackSearch, oidcCallbackQuery } from '@/features/auth/google-login'
import { apiErrorMessage } from '@/lib/api-error'

// Where auth-service sends the browser back after a Google login: checks the
// state, exchanges the code, then opens the page the user came for.
export function OidcCallback(search: OidcCallbackSearch) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const callback = useQuery(oidcCallbackQuery(search))
  const outcome = callback.data
  const next = outcome?.status === 'loggedIn' ? outcome.next : undefined

  useEffect(() => {
    if (next) void navigate({ href: next, replace: true })
  }, [navigate, next])

  const failure =
    outcome?.status === 'refused'
      ? t(`auth.oidc.errors.${outcome.reason}`)
      : callback.isError
        ? apiErrorMessage(t, callback.error)
        : undefined

  return (
    <div className="flex max-w-form flex-col gap-4">
      <PageHeader title={t('auth.oidc.callbackTitle')} />
      {failure ? (
        <>
          <FormAlert message={failure} />
          <TextLink to="/login">{t('auth.oidc.back')}</TextLink>
        </>
      ) : (
        <TextSkeleton lines={2} />
      )}
    </div>
  )
}
