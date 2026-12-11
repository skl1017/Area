import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'

// Errors the connector can put in `?error=` (contract v0, connectionCallback).
const ERRORS = ['access_denied', 'missing_scopes', 'server_error'] as const
type CallbackError = (typeof ERRORS)[number]

function isCallbackError(value: string | null): value is CallbackError {
  return (ERRORS as readonly (string | null)[]).includes(value)
}

// Where connector-service sends the user back after the provider flow.
export function ConnectionCallbackPage() {
  const { t } = useTranslation()
  const [params] = useSearchParams()
  const connected = params.get('status') === 'connected' && params.has('connectionId')
  const error = params.get('error')

  return (
    <section className="flex max-w-form flex-col gap-4" aria-labelledby="callback-title">
      <h1 id="callback-title" className="text-3xl font-bold">
        {t('connections.callback.title')}
      </h1>
      {connected ? (
        <p role="status">{t('connections.callback.connected')}</p>
      ) : (
        <p role="alert" className="text-danger">
          {t(
            isCallbackError(error)
              ? `connections.callback.errors.${error}`
              : 'connections.callback.errors.server_error',
          )}
        </p>
      )}
      <Link to="/connections" className="underline">
        {t('connections.callback.back')}
      </Link>
    </section>
  )
}
