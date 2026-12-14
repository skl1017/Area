import type { components } from '@area/shared/api/generated/connector'
import { useTranslation } from 'react-i18next'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card'
import { PendingIcon } from '@/components/ui-kit/pending-icon'

export type Connection = components['schemas']['Connection']

type ServiceCardProps = {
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
  name,
  headingId,
  connections,
  isConnecting,
  isLocked,
  onConnect,
  onDisconnect,
}: ServiceCardProps) {
  const { t } = useTranslation()

  return (
    <Card className="h-full">
      <CardHeader>
        <CardTitle>
          <h2 id={headingId} tabIndex={-1}>
            {name}
          </h2>
        </CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-4">
        {connections.length === 0 ? (
          <>
            <p className="text-muted-foreground">{t('connections.notConnected')}</p>
            <Button className="self-start" disabled={isLocked || isConnecting} onClick={onConnect}>
              {isConnecting && <PendingIcon />}
              {isConnecting
                ? t('connections.connecting')
                : t('connections.connect', { service: name })}
            </Button>
          </>
        ) : (
          <ul className="flex flex-col gap-4">
            {connections.map((connection) => {
              const paused = connection.status === 'paused_auth'
              const labels = { service: name, account: connection.accountLabel }
              return (
                <li key={connection.id} className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-medium break-all">{connection.accountLabel}</span>
                    <Badge variant={paused ? 'destructive' : 'secondary'}>
                      {paused ? t('connections.paused') : t('connections.active')}
                    </Badge>
                  </div>
                  {paused && <p className="text-destructive">{t('connections.pausedHint')}</p>}
                  <div className="flex flex-wrap gap-2">
                    <Button
                      variant={paused ? 'default' : 'outline'}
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
                      aria-label={t('connections.disconnectLabel', labels)}
                      onClick={() => onDisconnect(connection)}
                    >
                      {t('connections.disconnect')}
                    </Button>
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  )
}
