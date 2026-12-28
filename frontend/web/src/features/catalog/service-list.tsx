import type { CatalogService as Service } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { Link } from '@tanstack/react-router'
import { KeyRoundIcon, ZapIcon } from 'lucide-react'
import type { CSSProperties } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogQuery, thirdPartyServices } from '@/api/catalog'
import { Button } from '@/components/ui/button'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { ServiceChip } from '@/components/ui-kit/service-chip'
import { CardGridSkeleton } from '@/components/ui-kit/skeletons'
import { type CatalogLabel, useCatalogLabels } from '@/hooks/use-catalog-labels'
import { useIsLoggedIn } from '@/hooks/use-session'
import { apiErrorMessage } from '@/lib/api-error'

function nodeNames(service: Service, kinds: readonly string[], label: CatalogLabel): string[] {
  return service.nodes
    .filter((node) => kinds.includes(node.kind))
    .map((node) => label(node.nameKey, node.type))
}

// One service as a seed packet: its ink as the band, what it can start and
// what it can do written on the back.
function ServicePacket({ service, index }: { service: Service; index: number }) {
  const { t } = useTranslation()
  const label = useCatalogLabels()
  const name = label(service.nameKey, service.id)
  const triggers = nodeNames(service, ['trigger'], label)
  const reactions = nodeNames(service, ['reaction'], label)
  const others = nodeNames(service, ['condition'], label)
  const needsAccount = service.auth.type !== 'none'
  const loggedIn = useIsLoggedIn()

  return (
    <article
      style={{ animationDelay: `${Math.min(index, 8) * 50}ms` } satisfies CSSProperties}
      className="group flex h-full animate-rise flex-col overflow-hidden rounded-2xl bg-card shadow-sheet transition-[box-shadow,transform] duration-300 ease-out-expo hover:-translate-y-0.5 hover:shadow-lift"
    >
      <div className="flex items-center gap-4 border-b px-5 py-5">
        <ServiceChip serviceId={service.id} name={name} size="lg" />
        <div className="flex min-w-0 flex-col gap-1">
          <h3 className="truncate text-xl font-extrabold tracking-tight">{name}</h3>
          <p className="flex items-center gap-1.5 text-sm text-muted-foreground">
            {needsAccount ? (
              <KeyRoundIcon aria-hidden="true" className="size-3.5" />
            ) : (
              <ZapIcon aria-hidden="true" className="size-3.5" />
            )}
            {needsAccount ? t('home.service.needsAccount') : t('home.service.builtIn')}
          </p>
        </div>
      </div>
      <dl className="flex flex-1 flex-col gap-3 px-5 py-4 text-sm">
        {triggers.length > 0 && (
          <div className="flex flex-col gap-0.5">
            <dt className="font-semibold">{t('home.service.starts')}</dt>
            <dd className="text-muted-foreground">{triggers.join(' · ')}</dd>
          </div>
        )}
        {reactions.length > 0 && (
          <div className="flex flex-col gap-0.5">
            <dt className="font-semibold">{t('home.service.does')}</dt>
            <dd className="text-muted-foreground">{reactions.join(' · ')}</dd>
          </div>
        )}
        {others.length > 0 && (
          <div className="flex flex-col gap-0.5">
            <dt className="font-semibold">{t('home.service.checks')}</dt>
            <dd className="text-muted-foreground">{others.join(' · ')}</dd>
          </div>
        )}
      </dl>
      {loggedIn && (
        <div className="mt-auto border-t px-5 py-4">
          <Button asChild variant="outline" size="sm" className="w-full">
            <Link
              to="/connections"
              search={{ service: service.id }}
              aria-label={t('home.service.connectLabel', { name })}
            >
              {t('home.service.connect')}
            </Link>
          </Button>
        </div>
      )}
    </article>
  )
}

// Third-party services of the catalog, named in the language of the page.
// The list always comes from the API, never from the client: a new service
// shows up without a change here. Built-in nodes (`auth.type` none) stay
// in the catalog for the builder.
export function ServiceList({ labelledBy }: { labelledBy: string }) {
  const { t } = useTranslation()
  const catalog = useQuery(catalogQuery())

  if (catalog.isPending) return <CardGridSkeleton cards={6} />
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
  return (
    <ul aria-labelledby={labelledBy} className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
      {services.map((service, index) => (
        <li key={service.id}>
          <ServicePacket service={service} index={index} />
        </li>
      ))}
    </ul>
  )
}
