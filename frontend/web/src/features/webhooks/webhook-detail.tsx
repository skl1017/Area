import type { Webhook } from '@area/shared/api/types'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { webhookKeys, webhookSamplesQuery } from '@/api/webhooks'
import { DateTime } from '@/components/ui-kit/date-time'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import { TextLink } from '@/components/ui-kit/text-link'
import { WebhookSource, WebhookStateBadge } from '@/features/webhooks/webhook-cells'
import { currentLanguage } from '@/i18n'
import { copyText } from '@/lib/clipboard'

const AWAITING_POLL_MS = 4_000

const SETUP_STEP_KEYS = {
  github: ['step1', 'step2', 'step3', 'step4'] as const,
  linear: ['step1', 'step2', 'step3', 'step4'] as const,
} as const

function setupSteps(source: 'github' | 'linear') {
  return SETUP_STEP_KEYS[source]
}

type WebhookDetailProps = {
  webhook: Webhook
  onWebhookChange: (webhook: Webhook) => void
}

export function WebhookDetail({ webhook, onWebhookChange }: WebhookDetailProps) {
  const { t } = useTranslation()
  const language = currentLanguage()
  const queryClient = useQueryClient()
  const awaitingFirst = webhook.lastReceivedAt === null

  const samples = useQuery({
    ...webhookSamplesQuery(webhook.id),
    refetchInterval: awaitingFirst ? AWAITING_POLL_MS : false,
  })

  useEffect(() => {
    if (samples.isError) {
      console.error('Failed to load webhook samples', samples.error)
    }
  }, [samples.isError, samples.error])

  useEffect(() => {
    const first = samples.data?.items[0]
    if (!first || webhook.lastReceivedAt !== null) return
    onWebhookChange({ ...webhook, lastReceivedAt: first.receivedAt })
    void queryClient.invalidateQueries({ queryKey: webhookKeys.lists() })
  }, [samples.data, webhook, onWebhookChange, queryClient])

  return (
    <div className="flex min-w-0 flex-col gap-6">
      <dl className="flex flex-col gap-3.5">
        <DetailField label={t('webhooks.columns.name')}>{webhook.name}</DetailField>
        <DetailField label={t('webhooks.columns.source')}>
          <WebhookSource webhook={webhook} />
        </DetailField>
        <DetailField label={t('webhooks.columns.state')}>
          <WebhookStateBadge webhook={webhook} />
        </DetailField>
        <DetailField label={t('webhooks.columns.lastReceived')}>
          {webhook.lastReceivedAt === null ? (
            <span className="text-muted-foreground">{t('webhooks.lastReceived.never')}</span>
          ) : (
            <DateTime date={webhook.lastReceivedAt} language={language} />
          )}
        </DetailField>
      </dl>

      <HookUrlField webhook={webhook} />

      <SetupSteps webhook={webhook} />

      <section className="flex flex-col gap-3">
        <h3 className="font-heading text-lg font-bold">{t('webhooks.detail.samplesTitle')}</h3>
        {samples.isPending ? (
          <TextSkeleton lines={6} />
        ) : samples.isError ? (
          <FormAlert message={t('webhooks.detail.samplesError')} />
        ) : samples.data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            {awaitingFirst
              ? t('webhooks.detail.samplesAwaiting')
              : t('webhooks.detail.samplesEmpty')}
          </p>
        ) : (
          <ul className="flex flex-col gap-4">
            {samples.data.items.map((sample) => (
              <li key={sample.event} className="flex flex-col gap-2">
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-medium">{sample.event}</span>
                  <span className="text-sm text-muted-foreground">
                    <DateTime date={sample.receivedAt} language={language} />
                  </span>
                </div>
                <pre className="max-h-64 overflow-auto rounded-lg bg-muted p-3 font-mono text-xs">
                  {JSON.stringify(sample.body, null, 2)}
                </pre>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function SetupSteps({ webhook }: { webhook: Webhook }) {
  const { t } = useTranslation()
  if (webhook.source !== 'github' && webhook.source !== 'linear') return null
  const setupSource = webhook.source

  return (
    <section className="flex flex-col gap-2">
      <h3 className="font-heading text-lg font-bold">
        {t(`webhooks.detail.setup.${setupSource}.title`)}
      </h3>
      <ol className="list-decimal space-y-2 pl-5 text-sm text-muted-foreground">
        {setupSteps(setupSource).map((step) => (
          <li key={step}>{t(`webhooks.detail.setup.${setupSource}.${step}` as never)}</li>
        ))}
      </ol>
    </section>
  )
}

function DetailField({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b pb-3 last:border-0 last:pb-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-medium break-all">{children}</dd>
    </div>
  )
}

function HookUrlField({ webhook }: { webhook: Webhook }) {
  const { t } = useTranslation()
  const [copyFallback, setCopyFallback] = useState(false)
  const isCustom = webhook.source === 'custom'

  async function onCopy() {
    const ok = await copyText(webhook.hookUrl)
    if (ok) {
      toast.success(t('webhooks.detail.copySuccess'))
      return
    }
    setCopyFallback(true)
  }

  return (
    <div className="flex min-w-0 flex-col gap-2">
      <span className="text-sm font-medium">{t('webhooks.detail.url')}</span>
      {copyFallback ? (
        <TextFieldReadOnly value={webhook.hookUrl} />
      ) : (
        <button
          type="button"
          className="w-full min-w-0 cursor-pointer rounded-lg bg-muted px-3 py-2 text-left font-mono text-xs break-all outline-none hover:bg-muted/80 focus-visible:ring-3 focus-visible:ring-ring/50"
          onClick={() => void onCopy()}
        >
          {webhook.hookUrl}
        </button>
      )}
      {copyFallback ? (
        <p className="text-sm text-muted-foreground">{t('webhooks.detail.copyUnavailable')}</p>
      ) : (
        <p className="text-sm text-muted-foreground">{t('webhooks.detail.copyHint')}</p>
      )}
      {isCustom && (
        <p className="text-sm text-muted-foreground">{t('webhooks.detail.customUrlWarning')}</p>
      )}
    </div>
  )
}

function TextFieldReadOnly({ value }: { value: string }) {
  return (
    <input
      className="w-full min-w-0 rounded-lg border bg-background px-3 py-2 font-mono text-xs"
      readOnly
      value={value}
      onFocus={(event) => event.target.select()}
    />
  )
}

export function WebhookInUseList({ workflowIds }: { workflowIds: string[] }) {
  const { t } = useTranslation()

  return (
    <div className="flex flex-col gap-2 pt-2">
      <p className="text-sm">{t('webhooks.delete.inUseHint')}</p>
      <ul className="list-disc space-y-1 pl-5 text-sm">
        {workflowIds.map((workflowId) => (
          <li key={workflowId}>
            <TextLink to="/workflows/$workflowId" params={{ workflowId }}>
              {t('webhooks.delete.workflowLink', { workflowId })}
            </TextLink>
          </li>
        ))}
      </ul>
    </div>
  )
}
