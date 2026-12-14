import { useTranslation } from 'react-i18next'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { TextLink } from '@/components/ui-kit/text-link'

// Errors the connector can put in `?error=` (contract v0, connectionCallback).
const ERRORS = ['access_denied', 'missing_scopes', 'server_error'] as const
type CallbackError = (typeof ERRORS)[number]

function isCallbackError(value: string | undefined): value is CallbackError {
  return ERRORS.some((error) => error === value)
}

export type ConnectionCallbackSearch = {
  status?: string
  connectionId?: string
  error?: string
}

// Where connector-service sends the user back after the provider flow.
export function ConnectionCallback({ status, connectionId, error }: ConnectionCallbackSearch) {
  const { t } = useTranslation()
  const connected = status === 'connected' && Boolean(connectionId)

  return (
    <>
      {connected ? (
        <p role="status">{t('connections.callback.connected')}</p>
      ) : (
        <FormAlert
          message={t(
            isCallbackError(error)
              ? `connections.callback.errors.${error}`
              : 'connections.callback.errors.server_error',
          )}
        />
      )}
      <TextLink to="/connections">{t('connections.callback.back')}</TextLink>
    </>
  )
}
