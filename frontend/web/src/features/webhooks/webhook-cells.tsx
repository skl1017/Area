import type { Webhook } from '@area/shared/api/types'
import type { TFunction } from 'i18next'
import { EllipsisIcon, EyeIcon, Trash2Icon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { DateTime } from '@/components/ui-kit/date-time'
import { webhookLifecycleState } from '@/features/webhooks/webhook-state'
import type { Language } from '@/i18n'

const STATE_VARIANT = {
  missing_secret: 'destructive',
  awaiting_first_call: 'outline',
  active: 'success',
} as const

const WEBHOOK_SOURCES = ['github', 'linear', 'custom'] as const

type KnownWebhookSource = (typeof WEBHOOK_SOURCES)[number]

function isKnownWebhookSource(source: string): source is KnownWebhookSource {
  return (WEBHOOK_SOURCES as readonly string[]).includes(source)
}

export function webhookSourceLabel(t: TFunction, source: Webhook['source']): string {
  if (isKnownWebhookSource(source)) {
    return t(`webhooks.source.${source}`)
  }
  return t('webhooks.source.unknown', { source })
}

export function WebhookName({ webhook }: { webhook: Webhook }) {
  return <span className="truncate text-base font-semibold tracking-tight">{webhook.name}</span>
}

export function WebhookSource({ webhook }: { webhook: Webhook }) {
  const { t } = useTranslation()
  return (
    <Badge variant="secondary" className="font-normal">
      {webhookSourceLabel(t, webhook.source)}
    </Badge>
  )
}

export function WebhookStateBadge({ webhook }: { webhook: Webhook }) {
  const { t } = useTranslation()
  const state = webhookLifecycleState(webhook)
  return <Badge variant={STATE_VARIANT[state]}>{t(`webhooks.state.${state}`)}</Badge>
}

export function WebhookLastReceived({
  webhook,
  language,
}: {
  webhook: Webhook
  language: Language
}) {
  const { t } = useTranslation()
  if (webhook.lastReceivedAt === null) {
    return <span className="text-muted-foreground">{t('webhooks.lastReceived.never')}</span>
  }
  return <DateTime date={webhook.lastReceivedAt} language={language} />
}

type WebhookActionsProps = {
  webhook: Webhook
  onView: (webhook: Webhook) => void
  onDelete: (webhook: Webhook) => void
}

export function WebhookActions({ webhook, onView, onDelete }: WebhookActionsProps) {
  const { t } = useTranslation()
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon"
          aria-label={t('webhooks.actions.menu', { name: webhook.name })}
        >
          <EllipsisIcon aria-hidden="true" />
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={() => onView(webhook)}>
          <EyeIcon data-icon="inline-start" aria-hidden="true" />
          {t('webhooks.actions.view')}
        </DropdownMenuItem>
        <DropdownMenuItem variant="destructive" onSelect={() => onDelete(webhook)}>
          <Trash2Icon data-icon="inline-start" aria-hidden="true" />
          {t('webhooks.actions.delete')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  )
}
