import { useQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { CardListSkeleton } from '@/components/ui-kit/skeletons'
import { oidcCallbackQueryOptions } from '@/features/auth/google-login'
import type { OidcCallbackParams } from '@/features/auth/oidc'
import { apiErrorKey } from '@/lib/api-error'

// Checks the state and exchanges the code. On success the session opens and
// Stack.Protected on the root navigator leaves this screen for the app.
export function OidcCallback(params: OidcCallbackParams) {
  const { t } = useTranslation()
  const { api } = useApi()
  const router = useRouter()
  const callback = useQuery(oidcCallbackQueryOptions(api, params))

  const failure =
    callback.data?.status === 'refused'
      ? t(`auth.oidc.errors.${callback.data.reason}`)
      : callback.isError
        ? t(apiErrorKey(callback.error))
        : undefined

  if (failure === undefined) return <CardListSkeleton label={t('auth.oidc.pending')} />

  return (
    <View className="flex-1 gap-4 bg-background p-4">
      <Text className="text-destructive" role="alert">
        {failure}
      </Text>
      <Button onPress={() => router.replace('/login')}>
        <Text>{t('auth.oidc.back')}</Text>
      </Button>
    </View>
  )
}
