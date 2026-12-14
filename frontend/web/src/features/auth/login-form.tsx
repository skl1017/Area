import { type LoginValues, loginSchema } from '@area/shared/validation'
import { revalidateLogic, useForm } from '@tanstack/react-form'
import { useNavigate } from '@tanstack/react-router'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { TextField } from '@/components/ui-kit/text-field'
import { TextLink } from '@/components/ui-kit/text-link'
import { authFieldError } from '@/features/auth/field-message'
import { GoogleLoginButton } from '@/features/auth/google-login-button'
import { useLogin } from '@/features/auth/mutations'
import { ResendButton } from '@/features/auth/resend-button'
import { apiErrorCode, apiErrorMessage } from '@/lib/api-error'
import { focusFirstInvalid } from '@/lib/forms'

const FIELDS = ['email', 'password'] as const
const DEFAULT_VALUES: LoginValues = { email: '', password: '' }

// `next`: where to go once logged in, already checked by lib/safe-next.
export function LoginForm({ next }: { next: string }) {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const login = useLogin()
  const alertRef = useRef<HTMLDivElement>(null)

  // Checked on submit, then on every change (the shared zod schema).
  const form = useForm({
    defaultValues: DEFAULT_VALUES,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: loginSchema },
    onSubmit: ({ value }) =>
      login.mutate(value, {
        onSuccess: () => void navigate({ href: next, replace: true }),
        onError: () => alertRef.current?.focus(),
      }),
    onSubmitInvalid: ({ formApi }) => focusFirstInvalid(formApi.state.fieldMeta, FIELDS),
  })

  const failure = login.error

  return (
    <div className="flex flex-col gap-6">
      <FormAlert ref={alertRef} message={failure ? apiErrorMessage(t, failure) : undefined} />
      {apiErrorCode(failure) === 'EMAIL_NOT_VERIFIED' && login.variables && (
        <ResendButton email={login.variables.email} />
      )}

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
                error={authFieldError(t, field.state.meta.errors)}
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
                autoComplete="current-password"
                required
                value={field.state.value}
                onBlur={field.handleBlur}
                onChange={(event) => field.handleChange(event.target.value)}
                error={authFieldError(t, field.state.meta.errors)}
              />
            )}
          </form.Field>
        </FieldGroup>
        <Button type="submit" disabled={login.isPending}>
          {login.isPending && <PendingIcon />}
          {login.isPending ? t('auth.login.submitting') : t('auth.login.submit')}
        </Button>
      </form>

      <GoogleLoginButton next={next} />

      <p>
        {t('auth.login.noAccount')} <TextLink to="/register">{t('auth.register.link')}</TextLink>
      </p>
    </div>
  )
}
