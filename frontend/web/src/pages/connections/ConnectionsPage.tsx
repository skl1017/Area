import { useQueryClient } from '@tanstack/react-query'
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router'
import { useCatalog, useCatalogLabel } from '../../api/catalog'
import { connectorApi } from '../../api/client'
import type { components } from '../../api/generated/connector'
import { redirectTo } from '../../lib/navigation'
import type { CallbackResult } from './ConnectionsCallbackPage'

type Connection = components['schemas']['Connection']

export const CONNECTIONS_CALLBACK_PATH = '/connections/callback'

export function ConnectionsPage() {
  const { t } = useTranslation()
  const label = useCatalogLabel()
  const queryClient = useQueryClient()
  const result = (useLocation().state as { result?: CallbackResult } | null)?.result
  const resultRef = useRef<HTMLDivElement>(null)

  const catalog = useCatalog()
  const connections = connectorApi.useQuery('get', '/api/v1/connections')

  const authorize = connectorApi.useMutation('post', '/api/v1/connections/{service}/authorize', {
    // The provider sends the user back to the callback page of this site.
    onSuccess: (data) => redirectTo(data.authorizationUrl),
  })
  const remove = connectorApi.useMutation('delete', '/api/v1/connections/{connectionId}', {
    onSettled: () => queryClient.invalidateQueries({ queryKey: ['get', '/api/v1/connections'] }),
  })

  // Back from the provider: announce the result once the page is loaded.
  const loaded = catalog.isSuccess && connections.isSuccess
  useEffect(() => {
    if (result && loaded) resultRef.current?.focus()
  }, [result, loaded])

  function connect(service: string) {
    authorize.mutate({
      params: { path: { service } },
      body: { redirectUri: `${window.location.origin}${CONNECTIONS_CALLBACK_PATH}` },
    })
  }

  function disconnect(connection: Connection, serviceName: string) {
    const message = t('connections.confirmDelete', {
      service: serviceName,
      account: connection.accountLabel,
    })
    if (!window.confirm(message)) return
    remove.mutate({ params: { path: { connectionId: connection.id } } })
  }

  if (catalog.isPending || connections.isPending) {
    return (
      <>
        <h1>{t('connections.title')}</h1>
        <p role="status">{t('connections.loading')}</p>
      </>
    )
  }
  if (catalog.isError || connections.isError) {
    return (
      <>
        <h1>{t('connections.title')}</h1>
        <p role="alert">{t('errors.NETWORK')}</p>
      </>
    )
  }

  // Only OAuth2 services are connected from here; unknown auth types are
  // ignored, as the contract requires.
  const services = catalog.data.services.filter((s) => s.auth.type === 'oauth2')
  const busy = authorize.isPending || remove.isPending

  return (
    <>
      <h1>{t('connections.title')}</h1>
      <p>{t('connections.intro')}</p>

      <div ref={resultRef} tabIndex={-1} role="status">
        {result?.status === 'connected' && t('connections.result.connected')}
      </div>
      <div role="alert" className="form-alert">
        {result?.status === 'error' && t(`connections.result.${result.error}`)}
        {authorize.isError && t('connections.authorizeFailed')}
        {remove.isError && t('connections.deleteFailed')}
      </div>

      {services.length === 0 ? (
        <p>{t('connections.empty')}</p>
      ) : (
        <ul className="service-list">
          {services.map((service) => {
            const name = label(service.nameKey, service.id)
            const own = connections.data.items.filter((c) => c.service === service.id)
            const headingId = `service-${service.id}`
            return (
              <li key={service.id} className="service-card" aria-labelledby={headingId}>
                <h2 id={headingId}>{name}</h2>
                {own.length === 0 ? (
                  <p>{t('connections.notConnected')}</p>
                ) : (
                  <ul>
                    {own.map((connection) => (
                      <li key={connection.id}>
                        {connection.status === 'active'
                          ? t('connections.connectedAs', { account: connection.accountLabel })
                          : t('connections.pausedAuth', { account: connection.accountLabel })}{' '}
                        {connection.status === 'paused_auth' && (
                          <button type="button" disabled={busy} onClick={() => connect(service.id)}>
                            {t('connections.reconnect', { service: name })}
                          </button>
                        )}{' '}
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => disconnect(connection, name)}
                        >
                          {t('connections.disconnect', {
                            service: name,
                            account: connection.accountLabel,
                          })}
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
                <button type="button" disabled={busy} onClick={() => connect(service.id)}>
                  {own.length === 0
                    ? t('connections.connect', { service: name })
                    : t('connections.connectAnother', { service: name })}
                </button>
              </li>
            )
          })}
        </ul>
      )}
    </>
  )
}
