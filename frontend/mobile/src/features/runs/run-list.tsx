// Run history of a workflow, newest first. Pages follow the cursor: the list
// loads the next page when the user reaches its end.

import { runInfiniteListQueryOptions } from '@area/shared/api/runs'
import type { RunPage, RunSummary } from '@area/shared/api/types'
import { useInfiniteQuery } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { FlatList, Pressable, RefreshControl, View } from 'react-native'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Text } from '@/components/ui/text'
import { CardListSkeleton } from '@/components/ui-kit/skeletons'
import {
  formatDateTime,
  formatDuration,
  runModeKey,
  runStatusKey,
  uniqueById,
} from '@/features/runs/format'
import { language } from '@/i18n'
import { apiErrorKey } from '@/lib/api-error'

// Pages are flattened and deduplicated on `id` (see RunPage).
const runItems = (data: { pages: RunPage[] }): RunSummary[] =>
  uniqueById(data.pages.flatMap((page) => page.items))

type RunListProps = { workflowId: string }

export function RunList({ workflowId }: RunListProps) {
  const { t } = useTranslation()
  const { api } = useApi()
  const router = useRouter()
  const runs = useInfiniteQuery({
    ...runInfiniteListQueryOptions(api, { workflowId }),
    select: runItems,
  })

  if (runs.isError && !runs.data) {
    return (
      <View className="flex-1 gap-4 bg-background p-4">
        <Text className="text-destructive" role="alert">
          {t(apiErrorKey(runs.error))}
        </Text>
        <Button onPress={() => void runs.refetch()}>
          <Text>{t('runs.retry')}</Text>
        </Button>
      </View>
    )
  }

  if (!runs.data) return <CardListSkeleton label={t('runs.loading')} />

  return (
    <FlatList
      className="bg-background"
      contentContainerClassName="gap-3 p-4"
      data={runs.data}
      keyExtractor={(run) => run.id}
      refreshControl={
        <RefreshControl refreshing={runs.isRefetching} onRefresh={() => void runs.refetch()} />
      }
      onEndReached={() => {
        if (runs.hasNextPage && !runs.isFetchingNextPage) void runs.fetchNextPage()
      }}
      onEndReachedThreshold={0.5}
      ListEmptyComponent={<Text className="text-muted-foreground">{t('runs.empty')}</Text>}
      ListFooterComponent={
        runs.isFetchingNextPage ? <Skeleton className="h-16 w-full rounded-lg" /> : undefined
      }
      renderItem={({ item }) => (
        <RunRow
          run={item}
          onOpen={() => router.push({ pathname: '/runs/[runId]', params: { runId: item.id } })}
        />
      )}
    />
  )
}

function RunRow({ run, onOpen }: { run: RunSummary; onOpen: () => void }) {
  const { t } = useTranslation()
  const duration = formatDuration(run.durationMs, language)

  return (
    <Pressable
      role="button"
      accessibilityLabel={`${t(runStatusKey(run.status))}, ${formatDateTime(run.createdAt, language) ?? ''}`}
      accessibilityHint={t('runs.openLabel')}
      onPress={onOpen}
      className="gap-1 rounded-lg border border-border bg-card p-4"
    >
      <View className="flex-row items-center justify-between gap-2">
        <Text variant="large" className={run.status === 'failed' ? 'text-destructive' : undefined}>
          {t(runStatusKey(run.status))}
        </Text>
        <Text variant="muted">{t(runModeKey(run.mode))}</Text>
      </View>
      <Text variant="muted">{formatDateTime(run.createdAt, language)}</Text>
      {duration && (
        <Text variant="muted">
          {t('runs.duration')} : {duration}
        </Text>
      )}
    </Pressable>
  )
}
