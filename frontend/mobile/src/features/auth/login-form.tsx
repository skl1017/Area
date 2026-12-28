import { useMutation } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ScrollView, View } from 'react-native'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { TextField } from '@/components/ui-kit/text-field'
import { GoogleLoginButton } from '@/features/auth/google-login-button'
import {
  type FieldErrors,
  isUnverified,
  type LoginDraft,
  loginErrorKey,
  signIn,
} from '@/features/auth/login'
import { ResendButton } from '@/features/auth/resend-button'

const EMPTY: LoginDraft = { email: '', password: '' }

export function LoginForm() {
  const { t } = useTranslation()
  const router = useRouter()
  const { api, serverUrl } = useApi()
  const [draft, setDraft] = useState<LoginDraft>(EMPTY)
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({})

  const submit = useMutation({
    mutationFn: (values: LoginDraft) => signIn(api, values),
    onSuccess: (outcome) => {
      if (outcome.status === 'signedIn') router.replace('/')
      else setFieldErrors(outcome.errors)
    },
  })

  const fieldError = (field: keyof LoginDraft) => {
    const message = fieldErrors[field]
    return message ? t(message) : undefined
  }

  return (
    <ScrollView
      className="bg-background"
      contentContainerClassName="gap-4 p-4"
      keyboardShouldPersistTaps="handled"
    >
      {submit.isError && (
        <Text className="text-destructive" role="alert">
          {t(loginErrorKey(submit.error))}
        </Text>
      )}
      {isUnverified(submit.error) && <ResendButton email={submit.variables?.email ?? ''} />}

      <TextField
        label={t('auth.fields.email')}
        value={draft.email}
        onChangeText={(email) => setDraft({ ...draft, email })}
        editable={!submit.isPending}
        autoComplete="email"
        textContentType="emailAddress"
        keyboardType="email-address"
        returnKeyType="next"
        error={fieldError('email')}
      />
      <TextField
        label={t('auth.fields.password')}
        value={draft.password}
        onChangeText={(password) => setDraft({ ...draft, password })}
        editable={!submit.isPending}
        secureTextEntry
        autoComplete="password"
        textContentType="password"
        returnKeyType="done"
        onSubmitEditing={() => submit.mutate(draft)}
        error={fieldError('password')}
      />

      <Button
        disabled={submit.isPending}
        accessibilityLabel={submit.isPending ? t('auth.login.submitting') : t('auth.login.submit')}
        onPress={() => submit.mutate(draft)}
      >
        <Text>{submit.isPending ? t('auth.login.submitting') : t('auth.login.submit')}</Text>
      </Button>

      <GoogleLoginButton />
      <Button variant="link" onPress={() => router.push('/register')}>
        <Text>{t('auth.login.noAccount')}</Text>
      </Button>

      <View className="gap-2">
        <Text variant="muted">{t('auth.login.serverCurrent', { url: serverUrl })}</Text>
        <Button
          variant="link"
          accessibilityLabel={t('auth.login.server')}
          onPress={() => router.push('/server')}
        >
          <Text>{t('auth.login.server')}</Text>
        </Button>
      </View>
    </ScrollView>
  )
}
