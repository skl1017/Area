import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { useVerifyEmail } from '../../api/auth'
import { errorKey } from '@area/shared/api/problem'

// Target of the link in the confirmation e-mail: /verify-email?token=…
export function VerifyEmailPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''
  const verify = useVerifyEmail()

  // The token is single use: call once, even when StrictMode runs effects twice.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !token) return
    started.current = true
    verify.mutate({ token })
  }, [token, verify])

  return (
    <section className="flex max-w-form flex-col gap-4" aria-labelledby="verify-title">
      <h1 id="verify-title" className="text-3xl font-bold">
        {t('auth.verify.title')}
      </h1>
      {verify.isSuccess ? (
        <>
          <p role="status">{t('auth.verify.done')}</p>
          <Link to="/login" className="underline">
            {t('auth.login.link')}
          </Link>
        </>
      ) : !token || verify.isError ? (
        <>
          <p role="alert" className="text-danger">
            {verify.error ? t(errorKey(verify.error)) : t('errors.INVALID_TOKEN')}
          </p>
          <p>{t('auth.verify.retryHint')}</p>
          <Link to="/login" className="underline">
            {t('auth.login.link')}
          </Link>
        </>
      ) : (
        <p role="status">{t('auth.verify.pending')}</p>
      )}
    </section>
  )
}
