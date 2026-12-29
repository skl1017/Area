import type { CatalogService as Service } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { catalogQuery, thirdPartyServices } from '@/api/catalog'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { ServiceChip } from '@/components/ui-kit/service-chip'
import { ServiceMarqueeSkeleton } from '@/components/ui-kit/skeletons'
import { useCatalogLabels } from '@/hooks/use-catalog-labels'
import { apiErrorMessage } from '@/lib/api-error'

// Enough copies that a short catalog still fills the strip and can loop.
const MIN_TRACK_ITEMS = 8

function fillTrack(services: Service[]): { key: string; service: Service }[] {
  const copies = Math.ceil(MIN_TRACK_ITEMS / services.length)
  return Array.from({ length: copies }, (_, copy) =>
    services.map((service) => ({ key: `${copy}:${service.id}`, service })),
  ).flat()
}

function ServiceMark({ service }: { service: Service }) {
  const label = useCatalogLabels()
  const name = label(service.nameKey, service.id)
  return (
    <span className="flex shrink-0 items-center gap-2">
      <ServiceChip serviceId={service.id} name={name} />
      <span className="text-base font-semibold tracking-tight whitespace-nowrap">{name}</span>
    </span>
  )
}

function MarqueeTrack({
  items,
  hidden,
}: {
  items: { key: string; service: Service }[]
  hidden?: boolean
}) {
  return (
    <div aria-hidden={hidden || undefined} className="flex items-center gap-10 pr-10">
      {items.map((item) => (
        <ServiceMark key={item.key} service={item.service} />
      ))}
    </div>
  )
}

// Third-party services of the catalog, as a looping strip of icons.
// The list always comes from the API: a new service shows up without a
// change here. Built-in nodes (`auth.type` none) stay out of the vitrine.
export function ServiceMarquee({ labelledBy }: { labelledBy: string }) {
  const { t } = useTranslation()
  const catalog = useQuery(catalogQuery())
  const label = useCatalogLabels()

  if (catalog.isPending) return <ServiceMarqueeSkeleton items={6} />
  if (catalog.isError) return <FormAlert message={apiErrorMessage(t, catalog.error)} />
  const services = thirdPartyServices(catalog.data)
  if (services.length === 0) {
    return (
      <Empty>
        <EmptyHeader>
          <EmptyTitle>{t('home.empty')}</EmptyTitle>
        </EmptyHeader>
      </Empty>
    )
  }

  const track = fillTrack(services)
  const duration = `${Math.max(16, track.length * 3)}s`

  return (
    <div className="flex flex-col gap-3">
      <ul aria-labelledby={labelledBy} className="sr-only">
        {services.map((service) => (
          <li key={service.id}>{label(service.nameKey, service.id)}</li>
        ))}
      </ul>
      <div aria-hidden="true" className="overflow-hidden py-2">
        <div
          className="flex w-max animate-marquee motion-reduce:w-full motion-reduce:flex-wrap motion-reduce:gap-x-10 motion-reduce:gap-y-4"
          style={{ animationDuration: duration }}
        >
          <MarqueeTrack items={track} />
          <div className="motion-reduce:hidden">
            <MarqueeTrack items={track} hidden />
          </div>
        </div>
      </div>
    </div>
  )
}
