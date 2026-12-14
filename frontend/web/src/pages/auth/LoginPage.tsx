import { zodResolver } from '@hookform/resolvers/zod'
import { useRef } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Link, Navigate, useNavigate, useSearchParams } from 'react-router'
import { useLogin } from '../../api/auth'
import { errorKey } from '@area/shared/api/problem'
import { useIsLoggedIn } from '../../auth/useSession'
import { Button } from '../../components/Button'
import { TextField } from '../../components/TextField'
import { ResendButton } from './ResendButton'
import { fieldMessage, loginSchema, type LoginValues } from '@area/shared/validation/auth'
import { safeNext } from './schemas'

export function LoginPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const next = safeNext(params.get('next'))
  const loggedIn = useIsLoggedIn()
  const login = useLogin()
  const alertRef = useRef<HTMLDivElement>(null)

  // On submit, an invalid field gets the focus (react-hook-form's shouldFocusError).
  const form = useForm<LoginValues>({
    resolver: zodResolver(loginSchema),
    defaultValues: { email: '', password: '' },
  })
  const { errors } = form.formState
  const message = (field: keyof LoginValues) => {
    const key = fieldMessage(errors[field]?.message)
    return key && t(key)
  }

  if (loggedIn && !login.isPending) return <Navigate to={next} replace />

  const submit = (values: LoginValues) =>
    login.mutate(values, {
      onSuccess: () => navigate(next, { replace: true }),
      onError: () => alertRef.current?.focus(),
    })

  const failure = login.error
  const code = failure?.problem?.code

  return (
    <section className="flex max-w-form flex-col gap-4" aria-labelledby="login-title">
      <h1 id="login-title" className="text-3xl font-bold">
        {t('auth.login.title')}
      </h1>

      <div ref={alertRef} tabIndex={-1} role="alert" className="text-danger">
        {failure &&
          (code === 'TOO_MANY_ATTEMPTS' && failure.retryAfter
            ? t('errors.TOO_MANY_ATTEMPTS_WAIT', { count: failure.retryAfter })
            : t(errorKey(failure)))}
      </div>
      {code === 'EMAIL_NOT_VERIFIED' && <ResendButton email={form.getValues('email')} />}

      <form
        onSubmit={(event) => void form.handleSubmit(submit)(event)}
        noValidate
        className="flex flex-col gap-4"
      >
        <TextField
          id="email"
          label={t('auth.fields.email')}
          type="email"
          autoComplete="email"
          required
          error={message('email')}
          {...form.register('email')}
        />
        <TextField
          id="password"
          label={t('auth.fields.password')}
          type="password"
          autoComplete="current-password"
          required
          error={message('password')}
          {...form.register('password')}
        />
        <Button type="submit" variant="primary" disabled={login.isPending}>
          {login.isPending ? t('auth.login.submitting') : t('auth.login.submit')}
        </Button>
      </form>

      <p>
        {t('auth.login.noAccount')}{' '}
        <Link to="/register" className="underline">
          {t('auth.register.link')}
        </Link>
      </p>
    </section>
  )
}
