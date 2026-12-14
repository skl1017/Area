// The catalog of services, reached from the workflow list.
import { Stack } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { ServiceList } from '@/features/services/service-list'

export default function ServicesScreen() {
  const { t } = useTranslation()

  return (
    <>
      <Stack.Screen options={{ title: t('services.title') }} />
      <ServiceList />
    </>
  )
}
