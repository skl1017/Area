import { Stack, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { LogoutButton } from '@/features/auth/logout-button'
import { WorkflowList } from '@/features/workflows/workflow-list'

// Home of the session: the workflows, with the services and the server address
// one tap away. Logout lives here only, so the detail screens keep their back button.
export default function HomeScreen() {
  const { t } = useTranslation()
  const router = useRouter()

  return (
    <>
      <Stack.Screen
        options={{
          title: t('workflows.title'),
          headerLeft: () => <LogoutButton />,
          headerRight: () => (
            <View className="flex-row items-center">
              <Button
                variant="ghost"
                size="sm"
                accessibilityLabel={t('services.openLabel')}
                onPress={() => router.push('/services')}
              >
                <Text>{t('services.open')}</Text>
              </Button>
              <Button
                variant="ghost"
                size="sm"
                accessibilityLabel={t('server.openLabel')}
                onPress={() => router.push('/server')}
              >
                <Text>{t('server.open')}</Text>
              </Button>
            </View>
          ),
        }}
      />
      <WorkflowList />
    </>
  )
}
