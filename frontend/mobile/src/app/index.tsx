import { useQuery } from '@tanstack/react-query'
import { Redirect, Stack, router } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native'
import { api } from '../api/client'
import { send } from '../api/problem'
import { Button } from '../components/Button'
import { useServerUrl } from '../session/server'
import { colors, fontSize, spacing } from '../theme'

// Home: the server in use and the services it announces (`/about.json`).
// Placeholder until the workflows and runs screens (T166).
export default function HomeScreen() {
  const { t } = useTranslation()
  const serverUrl = useServerUrl()
  const about = useQuery({
    queryKey: ['about', serverUrl],
    enabled: serverUrl !== null,
    queryFn: () => send(() => api().workflow.GET('/about.json')),
  })

  if (!serverUrl) return <Redirect href="/server" />

  return (
    <View style={styles.screen}>
      <Stack.Screen options={{ title: t('home.title') }} />
      <Text style={styles.muted}>{t('home.server', { url: serverUrl })}</Text>
      <Button
        label={t('home.changeServer')}
        variant="secondary"
        onPress={() => router.push('/server')}
      />
      <Text accessibilityRole="header" style={styles.heading}>
        {t('home.services')}
      </Text>
      {about.isPending && <ActivityIndicator accessibilityLabel={t('home.loading')} />}
      {about.isError && (
        <View style={styles.error}>
          <Text accessibilityRole="alert" style={styles.errorText}>
            {t('home.error')}
          </Text>
          <Button label={t('common.retry')} onPress={() => void about.refetch()} />
        </View>
      )}
      {about.data && (
        <FlatList
          data={about.data.server.services}
          keyExtractor={(service) => service.name}
          ListEmptyComponent={<Text style={styles.muted}>{t('home.empty')}</Text>}
          renderItem={({ item }) => (
            <Text style={styles.item}>
              {t('home.service', {
                name: item.name,
                actions: item.actions.length,
                reactions: item.reactions.length,
              })}
            </Text>
          )}
        />
      )}
    </View>
  )
}

const styles = StyleSheet.create({
  screen: { flex: 1, padding: spacing.xl, gap: spacing.md, backgroundColor: colors.background },
  heading: { fontSize: fontSize.title, fontWeight: '700', color: colors.text },
  muted: { fontSize: fontSize.body, color: colors.muted },
  item: { fontSize: fontSize.body, color: colors.text, paddingVertical: spacing.sm },
  error: { gap: spacing.sm },
  errorText: { fontSize: fontSize.body, color: colors.danger },
})
