// Proof screen: the third-party catalog services, read through @area/shared.
import {
  catalogQueryOptions,
  catalogTranslationsQueryOptions,
  thirdPartyServices,
} from '@area/shared/api/catalog'
import { errorKey, isApiError } from '@area/shared/api/problem'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { FlatList, View } from 'react-native'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { CardListSkeleton } from '@/components/ui-kit/skeletons'
import { language } from '@/i18n'

export function ServiceList() {
  const { t } = useTranslation()
  const { api } = useApi()
  const services = useQuery({ ...catalogQueryOptions(api), select: thirdPartyServices })
  const labels = useQuery(catalogTranslationsQueryOptions(api, language))
  const error = services.error ?? labels.error

  if (error) {
    return (
      <View className="flex-1 gap-4 bg-background p-4">
        <Text className="text-destructive" role="alert">
          {t(isApiError(error) ? errorKey(error) : 'errors.UNKNOWN')}
        </Text>
        <Button
          onPress={() => {
            void services.refetch()
            void labels.refetch()
          }}
        >
          <Text>{t('services.retry')}</Text>
        </Button>
      </View>
    )
  }

  if (!services.data || !labels.data) {
    return <CardListSkeleton label={t('services.loading')} />
  }

  return (
    <FlatList
      className="bg-background"
      contentContainerClassName="gap-3 p-4"
      data={services.data}
      keyExtractor={(service) => service.id}
      ListEmptyComponent={<Text className="text-muted-foreground">{t('services.empty')}</Text>}
      renderItem={({ item }) => (
        <View className="rounded-lg border border-border bg-card p-4">
          <Text>{labels.data[item.nameKey] ?? item.id}</Text>
        </View>
      )}
    />
  )
}
