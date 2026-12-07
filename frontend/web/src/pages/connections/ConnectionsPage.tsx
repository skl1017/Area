import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { useCatalog, useCatalogLabel } from '../../api/catalog'
import {
  oauthServices,
  useConnectService,
  useConnections,
  useDisconnect,
  type CallbackResult,
  type Connection,
} from '../../api/connections'
import { Button } from '../../components/Button'

export function ConnectionsPage() {
  const { t } = useTranslation()
  const label = useCatalogLabel()
  const result = (useLocation().state as { result?: CallbackResult } | null)?.result
  const resultRef = useRef<HTMLDivElement>(null)

  const catalog = useCatalog()
  const connections = useConnections()
  const authorize = useConnectService()
  const remove = useDisconnect()

  // Back from the provider: announce the result once the page is loaded.
  const loaded = catalog.isSuccess && connections.isSuccess
  useEffect(() => {
    if (result && loaded) resultRef.current?.focus()
  }, [result, loaded])

  function disconnect(connection: Connection, serviceName: string) {
    const message = t('connections.confirmDelete', {
      service: serviceName,
      account: connection.accountLabel,
    })
    if (window.confirm(message)) remove.disconnect(connection.id)
  }

  const title = <h1 className="text-3xl font-bold">{t('connections.title')}</h1>

  if (catalog.isPending || connections.isPending) {
    return (
      <div className="flex flex-col gap-4">
        {title}
        <p role="status">{t('connections.loading')}</p>
      </div>
    )
  }
  if (catalog.isError || connections.isError) {
    return (
      <div className="flex flex-col gap-4">
        {title}
        <p role="alert" className="text-danger">
          {t('errors.NETWORK')}
        </p>
      </div>
    )
  }

  const services = oauthServices(catalog.data.services)
  const busy = authorize.isPending || remove.isPending

  return (
    <div className="flex flex-col gap-4">
      {title}
      <p>{t('connections.intro')}</p>

      <div ref={resultRef} tabIndex={-1} role="status">
        {result?.status === 'connected' && t('connections.result.connected')}
      </div>
      <div role="alert" className="text-danger">
        {result?.status === 'error' && t(`connections.result.${result.error}`)}
        {authorize.isError && t('connections.authorizeFailed')}
        {remove.isError && t('connections.deleteFailed')}
      </div>

      {services.length === 0 ? (
        <p>{t('connections.empty')}</p>
      ) : (
        <ul className="grid gap-4">
          {services.map((service) => {
            const name = label(service.nameKey, service.id)
            const own = connections.data.items.filter((c) => c.service === service.id)
            const headingId = `service-${service.id}`
            return (
              <li
                key={service.id}
                className="flex flex-col items-start gap-2 rounded-lg border border-border p-4"
                aria-labelledby={headingId}
              >
                <h2 id={headingId} className="text-2xl font-bold">
                  {name}
                </h2>
                {own.length === 0 ? (
                  <p>{t('connections.notConnected')}</p>
                ) : (
                  <ul className="flex list-disc flex-col gap-2 pl-5">
                    {own.map((connection) => (
                      <li key={connection.id}>
                        {connection.status === 'active'
                          ? t('connections.connectedAs', { account: connection.accountLabel })
                          : t('connections.pausedAuth', { account: connection.accountLabel })}{' '}
                        {connection.status === 'paused_auth' && (
                          <Button disabled={busy} onClick={() => authorize.connect(service.id)}>
                            {t('connections.reconnect', { service: name })}
                          </Button>
                        )}{' '}
                        <Button disabled={busy} onClick={() => disconnect(connection, name)}>
                          {t('connections.disconnect', {
                            service: name,
                            account: connection.accountLabel,
                          })}
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
                <Button disabled={busy} onClick={() => authorize.connect(service.id)}>
                  {own.length === 0
                    ? t('connections.connect', { service: name })
                    : t('connections.connectAnother', { service: name })}
                </Button>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
