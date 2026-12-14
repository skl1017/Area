// The user's workflows, with their switch. The builder is web only: this list
// enables, disables and opens the runs of a workflow.
import {
  catalogQueryOptions,
  catalogTranslationsQueryOptions,
  indexCatalog,
} from '@area/shared/api/catalog'
import type { WorkflowPage, WorkflowSummary } from '@area/shared/api/types'
import {
  disableWorkflow,
  enableWorkflow,
  workflowKeys,
  workflowListQueryOptions,
} from '@area/shared/api/workflows'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useRouter } from 'expo-router'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { FlatList, Pressable, RefreshControl, Switch, View } from 'react-native'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Skeleton } from '@/components/ui/skeleton'
import { Text } from '@/components/ui/text'
import { CardListSkeleton } from '@/components/ui-kit/skeletons'
import { type ToggleErrorKey, toggleErrorKey } from '@/features/workflows/toggle'
import { language } from '@/i18n'
import { apiErrorKey } from '@/lib/api-error'

const workflowItems = (page: WorkflowPage) => page.items

export function WorkflowList() {
  const { t } = useTranslation()
  const { api } = useApi()
  const router = useRouter()
  const queryClient = useQueryClient()
  const workflows = useQuery({ ...workflowListQueryOptions(api), select: workflowItems })
  const catalog = useQuery({ ...catalogQueryOptions(api), select: indexCatalog })
  const labels = useQuery(catalogTranslationsQueryOptions(api, language))

  useEffect(() => {
    if (catalog.error) console.error('Failed to load the trigger names', catalog.error)
  }, [catalog.error])

  const toggle = useMutation({
    mutationFn: ({ workflow, enabled }: { workflow: WorkflowSummary; enabled: boolean }) =>
      enabled ? enableWorkflow(api, workflow.id) : disableWorkflow(api, workflow.id),
    onError: (error) => {
      console.error('Failed to switch the workflow', error)
    },
    onSettled: () => {
      void queryClient.invalidateQueries({ queryKey: workflowKeys.all })
    },
  })

  // The trigger name, null while the catalog is loading. An unknown type is shown as is.
  const triggerLabel = (type: string): string | null => {
    if (catalog.isPending || labels.isPending) return null
    const nameKey = catalog.data?.get(type)?.node.nameKey
    return (nameKey && labels.data?.[nameKey]) || type
  }

  if (workflows.isError && !workflows.data) {
    return (
      <View className="flex-1 gap-4 bg-background p-4">
        <Text className="text-destructive" role="alert">
          {t(apiErrorKey(workflows.error))}
        </Text>
        <Button onPress={() => void workflows.refetch()}>
          <Text>{t('workflows.retry')}</Text>
        </Button>
      </View>
    )
  }

  if (!workflows.data) return <CardListSkeleton label={t('workflows.loading')} />

  return (
    <FlatList
      className="bg-background"
      contentContainerClassName="gap-3 p-4"
      data={workflows.data}
      keyExtractor={(workflow) => workflow.id}
      refreshControl={
        <RefreshControl
          refreshing={workflows.isRefetching}
          onRefresh={() => void workflows.refetch()}
        />
      }
      ListEmptyComponent={<Text className="text-muted-foreground">{t('workflows.empty')}</Text>}
      renderItem={({ item }) => {
        const pendingHere = toggle.isPending && toggle.variables?.workflow.id === item.id
        const failedHere = toggle.isError && toggle.variables?.workflow.id === item.id
        return (
          <WorkflowRow
            workflow={item}
            triggerLabel={triggerLabel(item.triggerType)}
            busy={pendingHere}
            failure={failedHere ? toggleErrorKey(toggle.error) : null}
            onOpen={() =>
              router.push({ pathname: '/workflows/[workflowId]', params: { workflowId: item.id } })
            }
            onToggle={(enabled) => toggle.mutate({ workflow: item, enabled })}
          />
        )
      }}
    />
  )
}

type WorkflowRowProps = {
  workflow: WorkflowSummary
  // null while the catalog loads.
  triggerLabel: string | null
  busy: boolean
  failure: ToggleErrorKey | null
  onOpen: () => void
  onToggle: (enabled: boolean) => void
}

function WorkflowRow({
  workflow,
  triggerLabel,
  busy,
  failure,
  onOpen,
  onToggle,
}: WorkflowRowProps) {
  const { t } = useTranslation()
  const name = workflow.name

  return (
    <View className="gap-2 rounded-lg border border-border bg-card p-4">
      <View className="flex-row items-center gap-3">
        <Pressable
          className="flex-1 gap-1"
          role="button"
          accessibilityLabel={name}
          accessibilityHint={t('workflows.openLabel', { name })}
          onPress={onOpen}
        >
          <Text variant="large">{name}</Text>
          {triggerLabel === null ? (
            <Skeleton className="h-4 w-1/2" />
          ) : (
            <Text variant="muted">{triggerLabel}</Text>
          )}
          {workflow.status === 'needs_update' && (
            <Text className="text-destructive">{t('workflows.state.needsUpdate')}</Text>
          )}
        </Pressable>
        <View className="items-center gap-1">
          <Switch
            value={workflow.enabled}
            disabled={busy}
            onValueChange={onToggle}
            accessibilityRole="switch"
            accessibilityLabel={t('workflows.enableSwitch', { name })}
            accessibilityState={{ checked: workflow.enabled, disabled: busy, busy }}
          />
          <Text variant="small">
            {workflow.enabled ? t('workflows.state.enabled') : t('workflows.state.disabled')}
          </Text>
        </View>
      </View>
      {failure && (
        <Text className="text-destructive" role="alert">
          {t(failure)}
        </Text>
      )}
    </View>
  )
}
