// One run: its status, its steps, and its live updates.
import { Stack, useLocalSearchParams } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { RunDetail } from '@/features/runs/run-detail'

export default function RunScreen() {
  const { t } = useTranslation()
  const { runId } = useLocalSearchParams<{ runId: string }>()

  return (
    <>
      <Stack.Screen options={{ title: t('runs.title') }} />
      <RunDetail runId={runId} />
    </>
  )
}
