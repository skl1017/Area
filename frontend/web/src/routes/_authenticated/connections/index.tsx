import { createFileRoute, type ErrorComponentProps } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { catalogQuery, catalogTranslationsQuery } from '@/api/catalog'
import { connectionsQuery } from '@/api/connections'
import { PageHeader } from '@/components/ui-kit/page-header'
import { RouteError } from '@/components/ui-kit/route-error'
import { CardGridSkeleton } from '@/components/ui-kit/skeletons'
import { ConnectableServices } from '@/features/connections/connectable-services'
import { currentLanguage } from '@/i18n'

export const Route = createFileRoute('/_authenticated/connections/')({
  loader: ({ context: { queryClient } }) =>
    Promise.all([
      queryClient.ensureQueryData(catalogQuery()),
      queryClient.ensureQueryData(connectionsQuery()),
      // Never fails the page: a service is then shown by its id.
      queryClient.prefetchQuery(catalogTranslationsQuery(currentLanguage())),
    ]),
  pendingComponent: ConnectionsPending,
  errorComponent: ConnectionsError,
  component: ConnectionsPage,
})

function ConnectionsHeader() {
  const { t } = useTranslation()
  return <PageHeader title={t('connections.title')} description={t('connections.intro')} />
}

function ConnectionsPage() {
  return (
    <>
      <ConnectionsHeader />
      <ConnectableServices />
    </>
  )
}

function ConnectionsPending() {
  return (
    <>
      <ConnectionsHeader />
      <CardGridSkeleton cards={3} />
    </>
  )
}

function ConnectionsError({ error }: ErrorComponentProps) {
  const { t } = useTranslation()
  return <RouteError title={t('connections.title')} error={error} />
}
