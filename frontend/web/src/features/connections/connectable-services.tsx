import { useSuspenseQuery } from '@tanstack/react-query'
import { useNavigate } from '@tanstack/react-router'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { catalogQuery, connectableServices } from '@/api/catalog'
import { connectionsQuery } from '@/api/connections'
import { Button } from '@/components/ui/button'
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { AddConnectionDialog } from '@/features/connections/add-connection-dialog'
import { DisconnectDialog, type DisconnectTarget } from '@/features/connections/disconnect-dialog'
import { useAuthorizeConnection } from '@/features/connections/mutations'
import { ServiceCard } from '@/features/connections/service-card'
import { useCatalogLabels } from '@/hooks/use-catalog-labels'
import { apiErrorMessage } from '@/lib/api-error'

function serviceHeadingId(serviceId: string): string {
  return `service-${serviceId}-title`
}

// Linked OAuth2 accounts only; new connections go through the add dialog,
// or start at once when Services sent a catalog id (`connectServiceId`).
export function ConnectableServices({ connectServiceId }: { connectServiceId?: string }) {
  const { t } = useTranslation()
  const { data: catalog } = useSuspenseQuery(catalogQuery())
  const { data: connections } = useSuspenseQuery(connectionsQuery())
  const label = useCatalogLabels()
  const authorize = useAuthorizeConnection()
  const navigate = useNavigate()
  const alertRef = useRef<HTMLDivElement>(null)
  const addButtonRef = useRef<HTMLButtonElement>(null)
  const startedFor = useRef<string | null>(null)
  const [addOpen, setAddOpen] = useState(false)
  const [dialogOpen, setDialogOpen] = useState(false)
  const [target, setTarget] = useState<DisconnectTarget | null>(null)
  const oauth2Services = connectableServices(catalog)
  const linkedServices = oauth2Services.filter((service) =>
    connections.items.some((item) => item.service === service.id),
  )
  const connectingServiceId =
    authorize.isPending && typeof authorize.variables === 'string' ? authorize.variables : null

  function connect(serviceId: string) {
    authorize.mutate(serviceId, {
      onSuccess: () => setAddOpen(false),
      onError: () => {
        setAddOpen(false)
        alertRef.current?.focus()
      },
    })
  }

  // Drop the search param so Back from the provider does not start again.
  // An unknown id is ignored: the page stays as a normal Connections visit.
  useEffect(() => {
    if (!connectServiceId || startedFor.current === connectServiceId) return
    startedFor.current = connectServiceId
    void navigate({ to: '/connections', search: {}, replace: true })
    if (!connectableServices(catalog).some((service) => service.id === connectServiceId)) return
    authorize.mutate(connectServiceId, {
      onError: () => alertRef.current?.focus(),
    })
  }, [authorize, catalog, connectServiceId, navigate])

  function focusAfterDisconnect() {
    if (!target) return
    const remaining = connections.items.filter((item) => item.id !== target.connectionId)
    if (remaining.length === 0) {
      addButtonRef.current?.focus()
      return
    }
    if (remaining.some((item) => item.service === target.serviceId)) {
      document.getElementById(target.headingId)?.focus()
      return
    }
    addButtonRef.current?.focus()
  }

  return (
    <>
      <FormAlert
        ref={alertRef}
        message={authorize.isError ? apiErrorMessage(t, authorize.error) : undefined}
      />
      <div className="flex flex-col gap-5">
        <div className="flex justify-end">
          <Button ref={addButtonRef} type="button" onClick={() => setAddOpen(true)}>
            {t('connections.add')}
          </Button>
        </div>
        {linkedServices.length === 0 ? (
          <Empty>
            <EmptyHeader>
              <EmptyTitle>{t('connections.empty')}</EmptyTitle>
              <EmptyDescription>{t('connections.emptyHint')}</EmptyDescription>
            </EmptyHeader>
          </Empty>
        ) : (
          <ul className="grid gap-5 sm:grid-cols-2 xl:grid-cols-3">
            {linkedServices.map((service) => {
              const name = label(service.nameKey, service.id)
              const headingId = serviceHeadingId(service.id)
              const accounts = connections.items.filter((item) => item.service === service.id)
              return (
                <li key={service.id}>
                  <ServiceCard
                    serviceId={service.id}
                    name={name}
                    headingId={headingId}
                    connections={accounts}
                    isConnecting={connectingServiceId === service.id}
                    isLocked={authorize.isPending}
                    onConnect={() => connect(service.id)}
                    onDisconnect={(connection) => {
                      setTarget({
                        connectionId: connection.id,
                        serviceId: service.id,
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
      </div>
      <AddConnectionDialog
        open={addOpen}
        onOpenChange={setAddOpen}
        services={oauth2Services}
        serviceName={(service) => label(service.nameKey, service.id)}
        connectingServiceId={connectingServiceId}
        locked={authorize.isPending}
        onConnect={connect}
      />
      <DisconnectDialog
        open={dialogOpen}
        target={target}
        onClose={() => setDialogOpen(false)}
        focusAfterDisconnect={focusAfterDisconnect}
      />
    </>
  )
}
