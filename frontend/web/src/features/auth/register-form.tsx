import { invalidFields, isApiError } from '@area/shared/api/problem'
import {
  PASSWORD_MAX,
  PASSWORD_MIN,
  type RegisterValues,
  registerSchema,
} from '@area/shared/validation'
import { revalidateLogic, useForm } from '@tanstack/react-form'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { PageHeader } from '@/components/ui-kit/page-header'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { TextField } from '@/components/ui-kit/text-field'
import { TextLink } from '@/components/ui-kit/text-link'
import { authFieldError } from '@/features/auth/field-message'
import { GoogleLoginButton } from '@/features/auth/google-login-button'
import { useRegister } from '@/features/auth/mutations'
import { ResendButton } from '@/features/auth/resend-button'
import { currentLanguage } from '@/i18n'
import { apiErrorMessage } from '@/lib/api-error'
import { focusFirstInvalid } from '@/lib/forms'

const FIELDS = ['email', 'password', 'confirm'] as const
const DEFAULT_VALUES: RegisterValues = { email: '', password: '', confirm: '' }
const NO_FIELDS: ReadonlySet<string> = new Set()

// The registration form, then the "check your inbox" screen that replaces it.
export function RegisterForm() {
  const { t } = useTranslation()
  const signUp = useRegister()
  const alertRef = useRef<HTMLDivElement>(null)

  const form = useForm({
    defaultValues: DEFAULT_VALUES,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: registerSchema },
    // The confirmation e-mail is written in the language of the page.
    onSubmit: ({ value: { email, password } }) =>
      signUp.mutate(
        { email, password, locale: currentLanguage() },
        { onError: () => alertRef.current?.focus() },
      ),
    onSubmitInvalid: ({ formApi }) => focusFirstInvalid(formApi.state.fieldMeta, FIELDS),
  })

  if (signUp.isSuccess) {
    return (
      <div className="flex max-w-form flex-col gap-4">
        <PageHeader title={t('auth.register.doneTitle')} focusOnMount />
        <p>{t('auth.register.doneText', { email: signUp.data.email })}</p>
        <ResendButton email={signUp.data.email} />
        <TextLink to="/login">{t('auth.login.link')}</TextLink>
      </div>
    )
  }

  // A 422 names the faulty fields: they are marked like a client-side error.
  const serverInvalid =
    signUp.error && isApiError(signUp.error) ? invalidFields(signUp.error) : NO_FIELDS

  return (
    <div className="flex max-w-form flex-col gap-6">
      <PageHeader title={t('auth.register.title')} />
      <FormAlert
        ref={alertRef}
        message={signUp.error ? apiErrorMessage(t, signUp.error) : undefined}
      />

      <form
        noValidate
        className="flex flex-col gap-6"
        onSubmit={(event) => {
          event.preventDefault()
          event.stopPropagation()
          void form.handleSubmit()
        }}
      >
        <FieldGroup>
          <form.Field name="email">
            {(field) => (
              <TextField
                id={field.name}
                name={field.name}
                label={t('auth.fields.email')}
                type="email"
                autoComplete="email"
                required
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                error={
                  authFieldError(t, field.state.meta.errors) ??
                  (serverInvalid.has('email') ? t('auth.fields.emailInvalid') : undefined)
                }
              />
            )}
          </form.Field>
          <form.Field name="password">
            {(field) => (
              <TextField
                id={field.name}
                name={field.name}
                label={t('auth.fields.password')}
                type="password"
                autoComplete="new-password"
                required
                hint={t('auth.fields.passwordHint', { min: PASSWORD_MIN, max: PASSWORD_MAX })}
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                error={
                  authFieldError(t, field.state.meta.errors) ??
                  (serverInvalid.has('password')
                    ? t('auth.fields.passwordInvalid', { min: PASSWORD_MIN, max: PASSWORD_MAX })
                    : undefined)
                }
              />
            )}
          </form.Field>
          <form.Field name="confirm">
            {(field) => (
              <TextField
                id={field.name}
                name={field.name}
                label={t('auth.fields.confirm')}
                type="password"
                autoComplete="new-password"
                required
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                error={authFieldError(t, field.state.meta.errors)}
              />
            )}
          </form.Field>
        </FieldGroup>
        <Button type="submit" disabled={signUp.isPending}>
          {signUp.isPending && <PendingIcon />}
          {signUp.isPending ? t('auth.register.submitting') : t('auth.register.submit')}
        </Button>
      </form>

      <GoogleLoginButton next="/" />

      <p>
        {t('auth.register.hasAccount')} <TextLink to="/login">{t('auth.login.link')}</TextLink>
      </p>
    </div>
  )
}
