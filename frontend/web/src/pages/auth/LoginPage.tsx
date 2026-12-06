import { useMutation } from '@tanstack/react-query'
import { useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { errorKey, isProblem } from '../../api/problem'
import { rawAuthClient } from '../../api/raw'
import { saveTokens } from '../../auth/session'
import { useIsLoggedIn } from '../../auth/useSession'
import { TextField } from '../../components/TextField'
import { ResendButton } from './ResendButton'
import { isEmail, safeNext } from './validation'

type LoginError = { problem: unknown; retryAfter: number | null }

export function LoginPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const loggedIn = useIsLoggedIn()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fieldErrors, setFieldErrors] = useState<{ email?: string; password?: string }>({})
  const alertRef = useRef<HTMLDivElement>(null)

  const login = useMutation<void, LoginError>({
    mutationFn: async () => {
      let result
      try {
        result = await rawAuthClient.POST('/api/v1/auth/login', { body: { email, password } })
      } catch (problem) {
        throw { problem, retryAfter: null }
      }
      const { data, error, response } = result
      if (!data) {
        const retryAfter = Number(response.headers.get('Retry-After')) || null
        throw { problem: error, retryAfter }
      }
      saveTokens(data)
    },
    onSuccess: () => navigate(next, { replace: true }),
    onError: () => alertRef.current?.focus(),
  })

  if (loggedIn && !login.isPending) return <Navigate to={next} replace />

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    const errors = {
      email: isEmail(email) ? undefined : t('auth.fields.emailInvalid'),
      password: password ? undefined : t('auth.fields.passwordRequired'),
    }
    setFieldErrors(errors)
    const firstInvalid = errors.email ? 'email' : errors.password ? 'password' : null
    if (firstInvalid) {
      document.getElementById(firstInvalid)?.focus()
      return
    }
    login.mutate()
  }

  const failure = login.error
  const code = failure && isProblem(failure.problem) ? failure.problem.code : null

  return (
    <section className="auth-page" aria-labelledby="login-title">
      <h1 id="login-title">{t('auth.login.title')}</h1>

      <div ref={alertRef} tabIndex={-1} role="alert" className="form-alert">
        {failure &&
          (code === 'TOO_MANY_ATTEMPTS' && failure.retryAfter
            ? t('errors.TOO_MANY_ATTEMPTS_WAIT', { count: failure.retryAfter })
            : t(errorKey(failure.problem)))}
      </div>
      {code === 'EMAIL_NOT_VERIFIED' && <ResendButton email={email} />}

      <form onSubmit={onSubmit} noValidate>
        <TextField
          id="email"
          label={t('auth.fields.email')}
          type="email"
          autoComplete="email"
          required
          value={email}
          onChange={setEmail}
          error={fieldErrors.email}
        />
        <TextField
          id="password"
          label={t('auth.fields.password')}
          type="password"
          autoComplete="current-password"
          required
          value={password}
          onChange={setPassword}
          error={fieldErrors.password}
        />
        <button type="submit" disabled={login.isPending}>
          {login.isPending ? t('auth.login.submitting') : t('auth.login.submit')}
        </button>
      </form>

      <p>
        {t('auth.login.noAccount')} <Link to="/register">{t('auth.register.link')}</Link>
      </p>
    </section>
  )
}
