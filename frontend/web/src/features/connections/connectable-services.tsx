import { useSuspenseQuery } from '@tanstack/react-query'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogQuery, connectableServices } from '@/api/catalog'
import { connectionsQuery } from '@/api/connections'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { DisconnectDialog, type DisconnectTarget } from '@/features/connections/disconnect-dialog'
import { useAuthorizeConnection } from '@/features/connections/mutations'
import { ServiceCard } from '@/features/connections/service-card'
import { useCatalogLabels } from '@/hooks/use-catalog-labels'
import { apiErrorMessage } from '@/lib/api-error'

function serviceHeadingId(serviceId: string): string {
  return `service-${serviceId}-title`
}

// The services that need an OAuth2 connection, from the catalog, with the
// user's accounts: a new service shows up here without a change.
export function ConnectableServices() {
  const { t } = useTranslation()
  const { data: catalog } = useSuspenseQuery(catalogQuery())
  const { data: connections } = useSuspenseQuery(connectionsQuery())
  const label = useCatalogLabels()
  const authorize = useAuthorizeConnection()
  const alertRef = useRef<HTMLDivElement>(null)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [target, setTarget] = useState<DisconnectTarget | null>(null)
  const services = connectableServices(catalog)

  function connect(service: string) {
    authorize.mutate(service, { onError: () => alertRef.current?.focus() })
  }

  return (
    <>
      <FormAlert
        ref={alertRef}
        message={authorize.isError ? apiErrorMessage(t, authorize.error) : undefined}
      />
      {services.length === 0 ? (
        <Empty>
          <EmptyHeader>
            <EmptyTitle>{t('connections.empty')}</EmptyTitle>
          </EmptyHeader>
        </Empty>
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
          {services.map((service) => {
            const name = label(service.nameKey, service.id)
            const headingId = serviceHeadingId(service.id)
            const connecting = authorize.isPending && authorize.variables === service.id
            return (
              <li key={service.id}>
                <ServiceCard
                  serviceId={service.id}
                  name={name}
                  headingId={headingId}
                  connections={connections.items.filter((c) => c.service === service.id)}
                  isConnecting={connecting}
                  isLocked={authorize.isPending}
                  onConnect={() => connect(service.id)}
                  onDisconnect={(connection) => {
                    setTarget({
                      connectionId: connection.id,
                      headingId,
                      service: name,
                      account: connection.accountLabel,
                    })
                    setDialogOpen(true)
                  }}
                />
              </li>
            )
          })}
        </ul>
      )}
      <DisconnectDialog
        open={dialogOpen}
        target={target}
        onClose={() => setDialogOpen(false)}
        focusAfterDisconnect={() => {
          if (target) document.getElementById(target.headingId)?.focus()
        }}
      />
    </>
  )
}
