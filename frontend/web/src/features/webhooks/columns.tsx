import type { Webhook } from '@area/shared/api/types'
import { createColumnHelper, type TableOptions } from '@tanstack/react-table'
import type { TFunction } from 'i18next'
import { Card, CardContent } from '@/components/ui/card'
import {
  WebhookActions,
  WebhookLastReceived,
  WebhookName,
  WebhookSource,
  WebhookStateBadge,
} from '@/features/webhooks/webhook-cells'
import type { Language } from '@/i18n'

const column = createColumnHelper<Webhook>()

type WebhookColumnsOptions = {
  t: TFunction
  language: Language
  onView: (webhook: Webhook) => void
  onDelete: (webhook: Webhook) => void
}

// GET /webhooks takes `limit` and `cursor` only: no column sorts or filters.
export function createWebhookColumns({
  t,
  language,
  onView,
  onDelete,
}: WebhookColumnsOptions): TableOptions<Webhook>['columns'] {
  return [
    column.accessor('name', {
      header: t('webhooks.columns.name'),
      cell: ({ row }) => <WebhookName webhook={row.original} />,
    }),
    column.accessor('source', {
      header: t('webhooks.columns.source'),
      cell: ({ row }) => <WebhookSource webhook={row.original} />,
    }),
    column.display({
      id: 'state',
      header: t('webhooks.columns.state'),
      cell: ({ row }) => <WebhookStateBadge webhook={row.original} />,
    }),
    column.display({
      id: 'lastReceived',
      header: t('webhooks.columns.lastReceived'),
      cell: ({ row }) => <WebhookLastReceived webhook={row.original} language={language} />,
    }),
    column.display({
      id: 'actions',
      header: () => <span className="sr-only">{t('webhooks.columns.actions')}</span>,
      cell: ({ row }) => (
        <WebhookActions webhook={row.original} onView={onView} onDelete={onDelete} />
      ),
    }),
  ]
}

type WebhookMobileCardProps = {
  webhook: Webhook
  language: Language
  onView: (webhook: Webhook) => void
  onDelete: (webhook: Webhook) => void
  t: TFunction
}

export function WebhookMobileCard({
  webhook,
  language,
  onView,
  onDelete,
  t,
}: WebhookMobileCardProps) {
  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-start justify-between gap-3">
          <div className="flex min-w-0 flex-col gap-2">
            <WebhookName webhook={webhook} />
            <WebhookSource webhook={webhook} />
          </div>
          <WebhookStateBadge webhook={webhook} />
        </div>
        <p className="text-sm text-muted-foreground">
          {t('webhooks.columns.lastReceived')}:{' '}
          <WebhookLastReceived webhook={webhook} language={language} />
        </p>
        <div className="flex justify-end">
          <WebhookActions webhook={webhook} onView={onView} onDelete={onDelete} />
        </div>
      </CardContent>
    </Card>
  )
}
