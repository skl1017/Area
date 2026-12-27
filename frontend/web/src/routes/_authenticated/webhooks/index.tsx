import type { Webhook } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, type ErrorComponentProps } from '@tanstack/react-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { webhookListQuery } from '@/api/webhooks'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/ui-kit/data-table'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { RouteError } from '@/components/ui-kit/route-error'
import { TableSkeleton } from '@/components/ui-kit/skeletons'
import { EMPTY_ROWS, useDataTable } from '@/components/ui-kit/use-data-table'
import { createWebhookColumns, WebhookMobileCard } from '@/features/webhooks/columns'
import { NoWebhook } from '@/features/webhooks/webhook-list-parts'
import {
  CLOSED_WEBHOOK_MODALS,
  type WebhookModalState,
  WebhookModals,
} from '@/features/webhooks/webhook-modals'
import { WebhooksHeader } from '@/features/webhooks/webhooks-header'
import { useCursorPagination } from '@/hooks/use-cursor-pagination'
import { currentLanguage } from '@/i18n'
import { apiErrorMessage } from '@/lib/api-error'
import { type CursorSearch, validateCursorSearch } from '@/lib/search'

const PAGE_SIZE = 10

function pageQuery(cursor: string | undefined) {
  return webhookListQuery({ limit: PAGE_SIZE, cursor })
}

function getRowId(webhook: Webhook): string {
  return webhook.id
}

export const Route = createFileRoute('/_authenticated/webhooks/')({
  validateSearch: validateCursorSearch,
  loaderDeps: ({ search }) => ({ cursor: search.cursor }),
  loader: async ({ context: { queryClient }, deps, cause }) => {
    if (cause === 'stay') return
    await queryClient.query({ ...pageQuery(deps.cursor), staleTime: 'static' })
  },
  pendingComponent: WebhooksPending,
  errorComponent: WebhooksError,
  component: WebhooksPage,
})

function WebhooksPage() {
  const { t } = useTranslation()
  const language = currentLanguage()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const list = useQuery(pageQuery(search.cursor))

  const [modals, setModals] = useState<WebhookModalState>(CLOSED_WEBHOOK_MODALS)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusHeading = useCallback(() => headingRef.current?.focus(), [])

  const onView = useCallback((webhook: Webhook) => {
    setModals((current) => ({
      ...current,
      view: { open: true, webhook },
    }))
  }, [])

  const onDelete = useCallback((webhook: Webhook) => {
    setModals((current) => ({
      ...current,
      deletion: { open: true, webhook, blockedWorkflowIds: undefined },
    }))
  }, [])

  const openCreate = useCallback(() => {
    setModals((current) => ({ ...current, createOpen: true }))
  }, [])

  const setSearch = useCallback((next: CursorSearch) => void navigate({ search: next }), [navigate])
  const pagination = useCursorPagination({ search, nextCursor: list.data?.nextCursor, setSearch })

  const columns = useMemo(
    () => createWebhookColumns({ t, language, onView, onDelete }),
    [t, language, onView, onDelete],
  )
  const table = useDataTable({ data: list.data?.items ?? EMPTY_ROWS, columns, getRowId })

  return (
    <>
      <WebhooksHeader ref={headingRef} onCreate={openCreate} />
      {list.isError && (
        <div className="flex flex-col items-start gap-4">
          <FormAlert message={apiErrorMessage(t, list.error)} />
          <Button variant="outline" onClick={() => void list.refetch()}>
            {t('actions.retry')}
          </Button>
        </div>
      )}
      {(!list.isError || list.data) && (
        <DataTable
          table={table}
          label={t('webhooks.title')}
          isLoading={list.isPending}
          isPlaceholderData={list.isPlaceholderData}
          loadingRows={PAGE_SIZE}
          pagination={pagination}
          empty={pagination.hasPrevious ? undefined : <NoWebhook />}
          renderMobileCard={(webhook) => (
            <WebhookMobileCard
              webhook={webhook}
              language={language}
              onView={onView}
              onDelete={onDelete}
              t={t}
            />
          )}
        />
      )}
      <WebhookModals state={modals} setState={setModals} focusAfterDelete={focusHeading} />
    </>
  )
}

function WebhooksPending() {
  return (
    <>
      <WebhooksHeader onCreate={() => undefined} />
      <TableSkeleton rows={PAGE_SIZE} cols={5} />
    </>
  )
}

function WebhooksError({ error }: ErrorComponentProps) {
  const { t } = useTranslation()
  return <RouteError title={t('webhooks.title')} error={error} />
}
