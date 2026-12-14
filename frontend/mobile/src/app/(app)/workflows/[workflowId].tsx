// The runs of one workflow.
import { workflowQueryOptions } from '@area/shared/api/workflows'
import { useQuery } from '@tanstack/react-query'
import { Stack, useLocalSearchParams } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { useApi } from '@/api/provider'
import { RunList } from '@/features/runs/run-list'

export default function WorkflowRunsScreen() {
  const { t } = useTranslation()
  const { api } = useApi()
  const { workflowId } = useLocalSearchParams<{ workflowId: string }>()
  const workflow = useQuery(workflowQueryOptions(api, workflowId))

  return (
    <>
      <Stack.Screen options={{ title: workflow.data?.name ?? t('runs.title') }} />
      <RunList workflowId={workflowId} />
    </>
  )
}
