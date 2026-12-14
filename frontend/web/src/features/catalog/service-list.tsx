import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { catalogQuery } from '@/api/catalog'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import { useCatalogLabels } from '@/hooks/use-catalog-labels'
import { apiErrorMessage } from '@/lib/api-error'

// The services of the catalog, named in the language of the page. The list
// always comes from the API, never from the client: a new service shows up
// without a change here.
export function ServiceList() {
  const { t } = useTranslation()
  const catalog = useQuery(catalogQuery())
  const label = useCatalogLabels()

  if (catalog.isPending) return <TextSkeleton lines={5} />
  if (catalog.isError) return <FormAlert message={apiErrorMessage(t, catalog.error)} />
  if (catalog.data.services.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t('home.empty')}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  }
  return (
    <ul className="list-disc pl-6">
      {catalog.data.services.map((service) => (
        <li key={service.id}>{label(service.nameKey, service.id)}</li>
      ))}
    </ul>
  )
}
