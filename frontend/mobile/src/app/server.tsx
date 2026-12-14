import { Stack, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'
import { ServerSettings } from '@/features/settings/server-settings'

// Public route: the login screen links here so the user can change the gateway before signing in.
export default function ServerScreen() {
  const { t } = useTranslation()
  const router = useRouter()

  return (
    <>
      <Stack.Screen options={{ title: t('server.title') }} />
      <View className="flex-1 bg-background p-4">
        <ServerSettings
          onSaved={() => {
            if (router.canGoBack()) router.back()
            else router.replace('/login')
          }}
        />
      </View>
    </>
  )
}
