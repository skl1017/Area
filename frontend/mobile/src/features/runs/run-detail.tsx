// One run and its steps. A run that has not ended is polled until it does.

import { isRunFinished, pollUntilFinished, runQueryOptions } from '@area/shared/api/runs'
import type { RunStep } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Platform, Pressable, ScrollView, View } from 'react-native'
import { useApi } from '@/api/provider'
import { Text } from '@/components/ui/text'
import { CardListSkeleton } from '@/components/ui-kit/skeletons'
import {
  formatDateTime,
  formatDuration,
  formatJson,
  runModeKey,
  runStatusKey,
  stepStatusKey,
} from '@/features/runs/format'
import { language } from '@/i18n'
import { apiErrorKey } from '@/lib/api-error'

const MONO = Platform.select({ ios: 'Menlo', default: 'monospace' })

type RunDetailProps = { runId: string }

export function RunDetail({ runId }: RunDetailProps) {
  const { t } = useTranslation()
  const { api } = useApi()
  const run = useQuery({ ...runQueryOptions(api, runId), refetchInterval: pollUntilFinished })

  if (run.isError && !run.data) {
    return (
      <View className="flex-1 gap-4 bg-background p-4">
        <Text className="text-destructive" role="alert">
          {t(apiErrorKey(run.error))}
        </Text>
      </View>
    )
  }

  if (!run.data) return <CardListSkeleton label={t('runs.loadingRun')} />

  const data = run.data

  return (
    <ScrollView className="bg-background" contentContainerClassName="gap-4 p-4">
      <View className="gap-2 rounded-lg border border-border bg-card p-4">
        <Text variant="h4" className={data.status === 'failed' ? 'text-destructive' : undefined}>
          {t(runStatusKey(data.status))}
        </Text>
        <Text variant="muted">{t(runModeKey(data.mode))}</Text>
        <Field label={t('runs.createdAt')} value={formatDateTime(data.createdAt, language)} />
        <Field label={t('runs.startedAt')} value={formatDateTime(data.startedAt, language)} />
        <Field label={t('runs.finishedAt')} value={formatDateTime(data.finishedAt, language)} />
        <Field label={t('runs.duration')} value={formatDuration(data.durationMs, language)} />
        {!isRunFinished(data) && <Text variant="muted">{t('runs.live')}</Text>}
        {data.error && (
          <Text className="text-destructive" role="alert">
            {t('runs.runError', { code: data.error.code, message: data.error.message })}
          </Text>
        )}
      </View>

      <Text variant="large">{t('runs.steps')}</Text>
      {data.steps.length === 0 && <Text className="text-muted-foreground">{t('runs.noStep')}</Text>}
      {data.steps.map((step) => (
        <StepCard key={step.nodeId} step={step} />
      ))}
    </ScrollView>
  )
}

function Field({ label, value }: { label: string; value: string | null }) {
  return (
    <View className="flex-row justify-between gap-3">
      <Text variant="muted">{label}</Text>
      <Text>{value ?? '-'}</Text>
    </View>
  )
}

function StepCard({ step }: { step: RunStep }) {
  const { t } = useTranslation()
  const duration = formatDuration(step.durationMs, language)

  return (
    <View className="gap-2 rounded-lg border border-border bg-card p-4">
      <View className="flex-row items-center justify-between gap-2">
        <Text variant="small">{step.nodeType}</Text>
        <Text variant="muted">{t(stepStatusKey(step.status))}</Text>
      </View>
      <Text variant="muted">
        {step.nodeId}
        {step.attempt > 0 ? ` · ${t('runs.attempt', { attempt: step.attempt })}` : ''}
        {duration ? ` · ${duration}` : ''}
      </Text>
      {step.error && (
        <Text className="text-destructive" role="alert">
          {t('runs.stepError', { code: step.error.code, message: step.error.message })}
        </Text>
      )}
      <Collapsible label={`${t('runs.inputs')} (${step.itemsIn.length})`} value={step.itemsIn} />
      <Collapsible label={`${t('runs.outputs')} (${step.itemsOut.length})`} value={step.itemsOut} />
      {step.truncated && <Text variant="muted">{t('runs.truncated')}</Text>}
    </View>
  )
}

// Folded by default: the stored data can be long.
function Collapsible({ label, value }: { label: string; value: unknown }) {
  const [open, setOpen] = useState(false)

  return (
    <View className="gap-2">
      <Pressable
        role="button"
        accessibilityLabel={label}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((current) => !current)}
        className="py-1"
      >
        <Text variant="small">{label}</Text>
      </Pressable>
      {open && (
        <Text selectable className="rounded-md bg-muted p-3 text-sm" style={{ fontFamily: MONO }}>
          {formatJson(value)}
        </Text>
      )}
    </View>
  )
}
