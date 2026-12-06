import { useMutation } from '@tanstack/react-query'
import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, Navigate } from 'react-router'
import { errorKey, invalidFields } from '../../api/problem'
import { rawAuthClient } from '../../api/raw'
import { useIsLoggedIn } from '../../auth/useSession'
import { TextField } from '../../components/TextField'
import type { Language } from '../../i18n'
import { ResendButton } from './ResendButton'
import { PASSWORD_MAX, PASSWORD_MIN, isEmail, isPasswordLongEnough } from './validation'

type Fields = { email?: string; password?: string; confirm?: string }

export function RegisterPage() {
  const { t, i18n } = useTranslation()
  const loggedIn = useIsLoggedIn()

  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [confirm, setConfirm] = useState('')
  const [fieldErrors, setFieldErrors] = useState<Fields>({})
  const alertRef = useRef<HTMLDivElement>(null)
  const doneRef = useRef<HTMLHeadingElement>(null)

  const register = useMutation({
    mutationFn: async () => {
      const { data, error } = await rawAuthClient.POST('/api/v1/auth/register', {
        // The confirmation e-mail is written in the language of the page.
        body: { email, password, locale: (i18n.resolvedLanguage ?? 'fr') as Language },
      })
      if (!data) throw error
      return data
    },
    onError: (error) => {
      // A 422 names the faulty fields: mark them like a client-side error.
      const fields = invalidFields(error)
      setFieldErrors({
        email: fields.has('email') ? t('auth.fields.emailInvalid') : undefined,
        password: fields.has('password')
          ? t('auth.fields.passwordInvalid', { min: PASSWORD_MIN, max: PASSWORD_MAX })
          : undefined,
      })
      alertRef.current?.focus()
    },
  })

  // The form is replaced by the confirmation: move focus to its title so that
  // screen readers announce it and keyboard users start from there.
  useEffect(() => {
    if (register.isSuccess) doneRef.current?.focus()
  }, [register.isSuccess])

  if (loggedIn) return <Navigate to="/" replace />

  if (register.isSuccess) {
    return (
      <section className="auth-page" aria-labelledby="register-done-title">
        <h1 id="register-done-title" ref={doneRef} tabIndex={-1}>
          {t('auth.register.doneTitle')}
        </h1>
        <p>{t('auth.register.doneText', { email: register.data.email })}</p>
        <ResendButton email={register.data.email} />
        <p>
          <Link to="/login">{t('auth.login.link')}</Link>
        </p>
      </section>
    )
  }

  function onSubmit(event: FormEvent) {
    event.preventDefault()
    const errors: Fields = {
      email: isEmail(email) ? undefined : t('auth.fields.emailInvalid'),
      password: isPasswordLongEnough(password)
        ? undefined
        : t('auth.fields.passwordInvalid', { min: PASSWORD_MIN, max: PASSWORD_MAX }),
      confirm: confirm === password ? undefined : t('auth.fields.confirmMismatch'),
    }
    setFieldErrors(errors)
    const firstInvalid = (['email', 'password', 'confirm'] as const).find((f) => errors[f])
    if (firstInvalid) {
      document.getElementById(firstInvalid)?.focus()
      return
    }
    register.mutate()
  }

  return (
    <section className="auth-page" aria-labelledby="register-title">
      <h1 id="register-title">{t('auth.register.title')}</h1>

      <div ref={alertRef} tabIndex={-1} role="alert" className="form-alert">
        {register.isError && t(errorKey(register.error))}
      </div>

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
          autoComplete="new-password"
          required
          value={password}
          onChange={setPassword}
          hint={t('auth.fields.passwordHint', { min: PASSWORD_MIN, max: PASSWORD_MAX })}
          error={fieldErrors.password}
        />
        <TextField
          id="confirm"
          label={t('auth.fields.confirm')}
          type="password"
          autoComplete="new-password"
          required
          value={confirm}
          onChange={setConfirm}
          error={fieldErrors.confirm}
        />
        <button type="submit" disabled={register.isPending}>
          {register.isPending ? t('auth.register.submitting') : t('auth.register.submit')}
        </button>
      </form>

      <p>
        {t('auth.register.hasAccount')} <Link to="/login">{t('auth.login.link')}</Link>
      </p>
    </section>
  )
}
