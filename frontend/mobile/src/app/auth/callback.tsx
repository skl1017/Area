import { Stack, useLocalSearchParams } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { OidcCallback } from '@/features/auth/oidc-callback'

// A repeated parameter comes as an array: auth-service never sends one.
function single(value: string | string[] | undefined): string | undefined {
  return typeof value === 'string' ? value : undefined
}

// Opened by the link area://auth/callback?code=…&state=… (or ?error=…&state=…).
export default function OidcCallbackScreen() {
  const { t } = useTranslation()
  const params = useLocalSearchParams()

  return (
    <>
      <Stack.Screen options={{ title: t('auth.oidc.callbackTitle') }} />
      <OidcCallback
        code={single(params.code)}
        state={single(params.state)}
        error={single(params.error)}
      />
    </>
  )
}
