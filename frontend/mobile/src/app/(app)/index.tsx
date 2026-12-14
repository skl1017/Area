import { Stack, useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { ServiceList } from '@/features/services/service-list'

export default function HomeScreen() {
  const { t } = useTranslation()
  const router = useRouter()

  return (
    <>
      <Stack.Screen
        options={{
          title: t('services.title'),
          headerRight: () => (
            <Button
              variant="ghost"
              size="sm"
              accessibilityLabel={t('server.openLabel')}
              onPress={() => router.push('/server')}
            >
              <Text>{t('server.open')}</Text>
            </Button>
          ),
        }}
      />
      <ServiceList />
    </>
  )
}
