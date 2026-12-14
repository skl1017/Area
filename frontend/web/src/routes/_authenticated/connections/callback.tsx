import { createFileRoute } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { PageHeader } from '@/components/ui-kit/page-header'
import {
  ConnectionCallback,
  type ConnectionCallbackSearch,
} from '@/features/connections/connection-callback'
import { optionalString, type SearchParams } from '@/lib/search'

// connector-service redirects here: `?status=connected&connectionId=…` or
// `?status=error&error=…`.
export const Route = createFileRoute('/_authenticated/connections/callback')({
  validateSearch: (search: SearchParams): ConnectionCallbackSearch => ({
    status: optionalString(search.status),
    connectionId: optionalString(search.connectionId),
    error: optionalString(search.error),
  }),
  component: ConnectionCallbackPage,
})

function ConnectionCallbackPage() {
  const { t } = useTranslation()
  const search = Route.useSearch()
  return (
    <div className="flex max-w-form flex-col gap-4">
      <PageHeader title={t('connections.callback.title')} />
      <ConnectionCallback {...search} />
    </div>
  )
}
