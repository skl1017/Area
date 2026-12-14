import { useMutation } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { TextInput, View } from 'react-native'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { type FieldErrors, type LoginDraft, loginErrorKey, signIn } from '@/features/auth/login'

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
    <View className="flex-1 gap-4 bg-background p-4">
      {submit.isError && (
        <Text className="text-destructive" role="alert">
          {t(loginErrorKey(submit.error))}
        </Text>
      )}

      <View className="gap-2">
        <Text variant="small">{t('auth.fields.email')}</Text>
        <TextInput
          className="h-10 rounded-md border border-input bg-background px-3 text-base text-foreground"
          value={draft.email}
          onChangeText={(email) => setDraft({ ...draft, email })}
          editable={!submit.isPending}
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="email"
          textContentType="emailAddress"
          keyboardType="email-address"
          returnKeyType="next"
          accessibilityLabel={t('auth.fields.email')}
        />
        {fieldError('email') && (
          <Text className="text-destructive" role="alert">
            {fieldError('email')}
          </Text>
        )}
      </View>

      <View className="gap-2">
        <Text variant="small">{t('auth.fields.password')}</Text>
        <TextInput
          className="h-10 rounded-md border border-input bg-background px-3 text-base text-foreground"
          value={draft.password}
          onChangeText={(password) => setDraft({ ...draft, password })}
          editable={!submit.isPending}
          secureTextEntry
          autoCapitalize="none"
          autoCorrect={false}
          autoComplete="password"
          textContentType="password"
          returnKeyType="done"
          onSubmitEditing={() => submit.mutate(draft)}
          accessibilityLabel={t('auth.fields.password')}
        />
        {fieldError('password') && (
          <Text className="text-destructive" role="alert">
            {fieldError('password')}
          </Text>
        )}
      </View>

      <Button
        disabled={submit.isPending}
        accessibilityLabel={submit.isPending ? t('auth.login.submitting') : t('auth.login.submit')}
        onPress={() => submit.mutate(draft)}
      >
        <Text>{submit.isPending ? t('auth.login.submitting') : t('auth.login.submit')}</Text>
      </Button>

      <View className="mt-auto gap-2">
        <Text variant="muted">{t('auth.login.serverCurrent', { url: serverUrl })}</Text>
        <Button
          variant="link"
          accessibilityLabel={t('auth.login.server')}
          onPress={() => router.push('/server')}
        >
          <Text>{t('auth.login.server')}</Text>
        </Button>
      </View>
    </View>
  )
}
