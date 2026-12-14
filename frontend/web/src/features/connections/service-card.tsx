import type { components } from '@area/shared/api/generated/connector'
import { cn } from 'cn'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { ServiceChip } from '@/components/ui-kit/service-chip'
import { StatusDot } from '@/components/ui-kit/status-badge'

export type Connection = components['schemas']['Connection']

type ServiceCardProps = {
  serviceId: string
  name: string
  // Id of the card's heading, focused when one of its accounts is removed.
  headingId: string
  // The user's accounts on this service.
  connections: readonly Connection[]
  // The provider URL of this service is being asked for.
  isConnecting: boolean
  // Another service is connecting: one flow at a time.
  isLocked: boolean
  // Starts the OAuth2 flow, to add an account or to renew its access.
  onConnect: () => void
  onDisconnect: (connection: Connection) => void
}

export function ServiceCard({
  serviceId,
  name,
  headingId,
  connections,
  isConnecting,
  isLocked,
  onConnect,
  onDisconnect,
}: ServiceCardProps) {
  const { t } = useTranslation()
  const anyPaused = connections.some((connection) => connection.status === 'paused_auth')

  return (
    <article className="flex h-full flex-col overflow-hidden rounded-2xl bg-card shadow-sheet">
      <header className="flex items-center gap-4 border-b px-5 py-5">
        <span
          className={cn(
            'transition-[filter] duration-300',
            connections.length === 0 && 'grayscale',
          )}
        >
          <ServiceChip serviceId={serviceId} name={name} size="lg" />
        </span>
        <div className="flex min-w-0 flex-col gap-1">
          <h2
            id={headingId}
            tabIndex={-1}
            className="truncate text-xl font-extrabold tracking-tight"
          >
            {name}
          </h2>
          <p className="flex items-center gap-2 text-sm text-muted-foreground">
            <StatusDot
              status={connections.length === 0 ? 'pending' : anyPaused ? 'failed' : 'succeeded'}
            />
            {connections.length === 0
              ? t('connections.notConnected')
              : t('connections.accounts', { count: connections.length })}
          </p>
        </div>
      </header>
      <div className="flex flex-1 flex-col gap-4 px-5 py-5">
        {connections.length === 0 ? (
          <Button className="self-start" disabled={isLocked || isConnecting} onClick={onConnect}>
            {isConnecting && <PendingIcon />}
            {isConnecting
              ? t('connections.connecting')
              : t('connections.connect', { service: name })}
          </Button>
        ) : (
          <ul className="flex flex-col gap-5">
            {connections.map((connection) => {
              const paused = connection.status === 'paused_auth'
              const labels = { service: name, account: connection.accountLabel }
              return (
                <li key={connection.id} className="flex flex-col gap-3">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-semibold break-all">{connection.accountLabel}</span>
                    <Badge variant={paused ? 'destructive' : 'success'}>
                      {paused ? t('connections.paused') : t('connections.active')}
                    </Badge>
                  </div>
                  {paused && (
                    <p className="text-sm text-destructive">{t('connections.pausedHint')}</p>
                  )}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant={paused ? 'action' : 'outline'}
                      size="sm"
                      disabled={isLocked || isConnecting}
                      aria-label={
                        isConnecting ? undefined : t('connections.reconnectLabel', labels)
                      }
                      onClick={onConnect}
                    >
                      {isConnecting && <PendingIcon />}
                      {isConnecting ? t('connections.connecting') : t('connections.reconnect')}
                    </Button>
                    <Button
                      variant="ghost"
                      size="sm"
                      aria-label={t('connections.disconnectLabel', labels)}
                      onClick={() => onDisconnect(connection)}
                      className="hover:bg-destructive-soft hover:text-destructive"
                    >
                      {t('connections.disconnect')}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </div>
    </article>
  )
}
