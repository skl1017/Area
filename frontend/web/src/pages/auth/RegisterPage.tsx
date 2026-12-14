import { zodResolver } from '@hookform/resolvers/zod'
import { useRef } from 'react'
import { useForm } from 'react-hook-form'
import { useTranslation } from 'react-i18next'
import { Link, Navigate } from 'react-router'
import { useRegister } from '../../api/auth'
import { errorKey, invalidFields } from '@area/shared/api/problem'
import { useIsLoggedIn } from '../../auth/useSession'
import { Button } from '../../components/Button'
import { TextField } from '../../components/TextField'
import type { Language } from '../../i18n'
import { ResendButton } from './ResendButton'
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  fieldMessage,
  registerSchema,
  type RegisterValues,
} from '@area/shared/validation/auth'

// The form is replaced by the confirmation: its title takes the focus when it
// appears, so screen readers announce it and keyboard users start from there.
function focusOnMount(element: HTMLElement | null) {
  element?.focus()
}

export function RegisterPage() {
  const { t, i18n } = useTranslation()
  const loggedIn = useIsLoggedIn()
  const signUp = useRegister()
  const alertRef = useRef<HTMLDivElement>(null)

  // On submit, an invalid field gets the focus (react-hook-form's shouldFocusError).
  const form = useForm<RegisterValues>({
    resolver: zodResolver(registerSchema),
    defaultValues: { email: '', password: '', confirm: '' },
  })
  const { errors } = form.formState
  const message = (field: keyof RegisterValues) => {
    const key = fieldMessage(errors[field]?.message)
    return key && t(key, { min: PASSWORD_MIN, max: PASSWORD_MAX })
  }

  if (loggedIn) return <Navigate to="/" replace />

  if (signUp.isSuccess) {
    return (
      <section className="flex max-w-form flex-col gap-4" aria-labelledby="register-done-title">
        <h1
          id="register-done-title"
          ref={focusOnMount}
          tabIndex={-1}
          className="text-3xl font-bold"
        >
          {t('auth.register.doneTitle')}
        </h1>
        <p>{t('auth.register.doneText', { email: signUp.data.email })}</p>
        <ResendButton email={signUp.data.email} />
        <Link to="/login" className="underline">
          {t('auth.login.link')}
        </Link>
      </section>
    )
  }

  const submit = ({ email, password }: RegisterValues) => {
    // The confirmation e-mail is written in the language of the page.
    const locale = (i18n.resolvedLanguage ?? 'fr') as Language
    signUp.mutate(
      { email, password, locale },
      {
        onError: (error) => {
          // A 422 names the faulty fields: mark them like a client-side error.
          const fields = invalidFields(error)
          if (fields.has('email')) form.setError('email', { message: 'auth.fields.emailInvalid' })
          if (fields.has('password')) {
            form.setError('password', { message: 'auth.fields.passwordInvalid' })
          }
          alertRef.current?.focus()
        },
      },
    )
  }

  return (
    <section className="flex max-w-form flex-col gap-4" aria-labelledby="register-title">
      <h1 id="register-title" className="text-3xl font-bold">
        {t('auth.register.title')}
      </h1>

      <div ref={alertRef} tabIndex={-1} role="alert" className="text-danger">
        {signUp.error && t(errorKey(signUp.error))}
      </div>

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
          autoComplete="new-password"
          required
          hint={t('auth.fields.passwordHint', { min: PASSWORD_MIN, max: PASSWORD_MAX })}
          error={message('password')}
          {...form.register('password')}
        />
        <TextField
          id="confirm"
          label={t('auth.fields.confirm')}
          type="password"
          autoComplete="new-password"
          required
          error={message('confirm')}
          {...form.register('confirm')}
        />
        <Button type="submit" variant="primary" disabled={signUp.isPending}>
          {signUp.isPending ? t('auth.register.submitting') : t('auth.register.submit')}
        </Button>
      </form>

      <p>
        {t('auth.register.hasAccount')}{' '}
        <Link to="/login" className="underline">
          {t('auth.login.link')}
        </Link>
      </p>
    </section>
  )
}
