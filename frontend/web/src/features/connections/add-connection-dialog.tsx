import type { CatalogService } from '@area/shared/api/types'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { ResponsiveModal } from '@/components/ui-kit/responsive-modal'
import { ServiceChip } from '@/components/ui-kit/service-chip'

type AddConnectionDialogProps = {
  open: boolean
  onOpenChange: (open: boolean) => void
  services: readonly CatalogService[]
  serviceName: (service: CatalogService) => string
  connectingServiceId: string | null
  locked: boolean
  onConnect: (serviceId: string) => void
}

// OAuth2 services from the catalog; picking one starts the authorize flow.
export function AddConnectionDialog({
  open,
  onOpenChange,
  services,
  serviceName,
  connectingServiceId,
  locked,
  onConnect,
}: AddConnectionDialogProps) {
  const { t } = useTranslation()

  return (
    <ResponsiveModal
      open={open}
      onOpenChange={onOpenChange}
      title={t('connections.addTitle')}
      description={t('connections.addDescription')}
    >
      {services.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('connections.addEmpty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {services.map((service) => {
            const name = serviceName(service)
            const connecting = connectingServiceId === service.id
            return (
              <li key={service.id}>
                <Button
                  type="button"
                  variant="outline"
                  className="h-auto w-full justify-start gap-3 px-4 py-3"
                  disabled={locked || connecting}
                  aria-label={t('connections.connect', { service: name })}
                  onClick={() => onConnect(service.id)}
                >
                  <span aria-hidden="true">
                    <ServiceChip serviceId={service.id} name={name} size="sm" />
                  </span>
                  <span className="min-w-0 flex-1 truncate text-left font-semibold">{name}</span>
                  {connecting && <PendingIcon />}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </ResponsiveModal>
  )
}
