import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { errorKey } from '../../api/problem'
import { rawAuthClient } from '../../api/raw'

// Target of the link in the confirmation e-mail: /verify-email?token=…
export function VerifyEmailPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const token = params.get('token') ?? ''

  const verify = useMutation({
    mutationFn: async () => {
      const { error, response } = await rawAuthClient.POST('/api/v1/auth/verify-email', {
        body: { token },
      })
      if (!response.ok) throw error
    },
  })

  // The token is single use: call once, even when StrictMode runs effects twice.
  const started = useRef(false)
  useEffect(() => {
    if (started.current || !token) return
    started.current = true
    verify.mutate()
  }, [token, verify])

  const failed = !token || verify.isError

  return (
    <section className="auth-page" aria-labelledby="verify-title">
      <h1 id="verify-title">{t('auth.verify.title')}</h1>
      {verify.isSuccess ? (
        <>
          <p role="status">{t('auth.verify.done')}</p>
          <Link to="/login">{t('auth.login.link')}</Link>
        </>
      ) : failed ? (
        <>
          <p role="alert">{token ? t(errorKey(verify.error)) : t('errors.INVALID_TOKEN')}</p>
          <p>{t('auth.verify.retryHint')}</p>
          <Link to="/login">{t('auth.login.link')}</Link>
        </>
      ) : (
        <p role="status">{t('auth.verify.pending')}</p>
      )}
    </section>
  )
}
