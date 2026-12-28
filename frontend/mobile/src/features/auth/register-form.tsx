import { invalidFields, isApiError } from '@area/shared/api/problem'
import {
  type FieldMessage,
  PASSWORD_MAX,
  PASSWORD_MIN,
  type RegisterValues,
  registerSchema,
} from '@area/shared/validation'
import { revalidateLogic, useForm } from '@tanstack/react-form'
import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { ScrollView } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { TextField } from '@/components/ui-kit/text-field'
import { fieldErrorKey } from '@/features/auth/field-error'
import { GoogleLoginButton } from '@/features/auth/google-login-button'
import { useRegister } from '@/features/auth/mutations'
import { ResendButton } from '@/features/auth/resend-button'
import { language } from '@/i18n'
import { apiErrorKey } from '@/lib/api-error'

const DEFAULT_VALUES: RegisterValues = { email: '', password: '', confirm: '' }
const LIMITS = { min: PASSWORD_MIN, max: PASSWORD_MAX }

// The registration form, then the "check your inbox" screen that replaces it.
// The link of the e-mail opens the web client, which confirms the address.
export function RegisterForm() {
  const { t } = useTranslation()
  const router = useRouter()
  const signUp = useRegister()

  const form = useForm({
    defaultValues: DEFAULT_VALUES,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: registerSchema },
    onSubmit: ({ value: { email, password } }) =>
      signUp.mutate({ email, password, locale: language }),
  })

  if (signUp.isSuccess) {
    return (
      <ScrollView className="bg-background" contentContainerClassName="gap-4 p-4">
        <Text variant="h3" accessibilityLiveRegion="polite">
          {t('auth.register.doneTitle')}
        </Text>
        <Text>{t('auth.register.doneText', { email: signUp.data.email })}</Text>
        <Button onPress={() => router.dismissTo('/login')}>
          <Text>{t('auth.login.link')}</Text>
        </Button>
        <ResendButton email={signUp.data.email} />
      </ScrollView>
    )
  }

  // A 422 names the faulty fields: they are marked like a client-side error.
  const refused = isApiError(signUp.error) ? invalidFields(signUp.error) : new Set<string>()
  const message = (
    errors: readonly unknown[],
    field: keyof RegisterValues,
    invalid: FieldMessage,
  ) => {
    const key = fieldErrorKey(errors) ?? (refused.has(field) ? invalid : undefined)
    return key && t(key, LIMITS)
  }

  return (
    <ScrollView
      className="bg-background"
      contentContainerClassName="gap-4 p-4"
      keyboardShouldPersistTaps="handled"
    >
      {signUp.isError && (
        <Text className="text-destructive" role="alert">
          {t(apiErrorKey(signUp.error))}
        </Text>
      )}

      <form.Field name="email">
        {(field) => (
          <TextField
            label={t('auth.fields.email')}
            value={field.state.value}
            onChangeText={field.handleChange}
            onBlur={field.handleBlur}
            editable={!signUp.isPending}
            autoComplete="email"
            keyboardType="email-address"
            error={message(field.state.meta.errors, 'email', 'auth.fields.emailInvalid')}
          />
        )}
      </form.Field>
      <form.Field name="password">
        {(field) => (
          <TextField
            label={t('auth.fields.password')}
            hint={t('auth.fields.passwordHint', LIMITS)}
            value={field.state.value}
            onChangeText={field.handleChange}
            onBlur={field.handleBlur}
            editable={!signUp.isPending}
            secureTextEntry
            autoComplete="new-password"
            error={message(field.state.meta.errors, 'password', 'auth.fields.passwordInvalid')}
          />
        )}
      </form.Field>
      <form.Field name="confirm">
        {(field) => (
          <TextField
            label={t('auth.fields.confirm')}
            value={field.state.value}
            onChangeText={field.handleChange}
            onBlur={field.handleBlur}
            editable={!signUp.isPending}
            secureTextEntry
            autoComplete="new-password"
            returnKeyType="done"
            onSubmitEditing={() => void form.handleSubmit()}
            error={message(field.state.meta.errors, 'confirm', 'auth.fields.confirmMismatch')}
          />
        )}
      </form.Field>

      <Button disabled={signUp.isPending} onPress={() => void form.handleSubmit()}>
        <Text>{signUp.isPending ? t('auth.register.submitting') : t('auth.register.submit')}</Text>
      </Button>
      <GoogleLoginButton />
      <Button variant="link" onPress={() => router.dismissTo('/login')}>
        <Text>{t('auth.register.hasAccount')}</Text>
      </Button>
    </ScrollView>
  )
}
