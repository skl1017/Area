import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useAuthorizeConnection } from '../../api/connections'
import { workflowApi } from '../../api/client'
import { errorKey } from '@area/shared/api/problem'
import { Button } from '../../components/Button'

// Lists the services that need an OAuth2 connection. The list comes from the
// catalog, never from the client: a new service shows up here without a change.
export function ConnectionsPage() {
  const { t } = useTranslation()
  const catalog = workflowApi.useQuery('get', '/api/v1/catalog')
  const authorize = useAuthorizeConnection()
  const alertRef = useRef<HTMLParagraphElement>(null)

  // A service with another auth type is ignored (the catalog may grow).
  const services = catalog.data?.services.filter((service) => service.auth.type === 'oauth2') ?? []

  function connect(service: string) {
    authorize.mutate(service, {
      // Leaves the app for the provider; the connector brings the user back.
      onSuccess: (url) => window.location.assign(url),
      onError: () => alertRef.current?.focus(),
    })
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="connections-title">
      <h1 id="connections-title" className="text-3xl font-bold">
        {t('connections.title')}
      </h1>
      <p>{t('connections.intro')}</p>

      {authorize.isError && (
        <p ref={alertRef} role="alert" tabIndex={-1} className="text-danger">
          {t(errorKey(authorize.error))}
        </p>
      )}

      {catalog.isPending ? (
        <p role="status">{t('home.loading')}</p>
      ) : catalog.isError ? (
        <p role="alert">{t('home.error')}</p>
      ) : services.length === 0 ? (
        <p>{t('connections.empty')}</p>
      ) : (
        <ul className="flex flex-col gap-2">
          {services.map((service) => (
            <li key={service.id} className="flex items-center gap-4">
              <span className="font-bold">{service.id}</span>
              <Button
                variant="primary"
                disabled={authorize.isPending}
                onClick={() => connect(service.id)}
              >
                {authorize.isPending && authorize.variables === service.id
                  ? t('connections.connecting')
                  : t('connections.connect', { service: service.id })}
              </Button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
