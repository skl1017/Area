// Turns any failure of an API call into a sentence for the user, through the
// shared `errors.*` strings (@area/shared/i18n).
import { errorKey, isApiError } from '@area/shared/api/problem'
import type { TFunction } from 'i18next'

// The RFC 9457 `code` of an API error, or undefined for any other failure.
export function apiErrorCode(error: unknown): string | undefined {
  return isApiError(error) ? error.problem?.code : undefined
}

export function apiErrorMessage(t: TFunction, error: unknown): string {
  if (!isApiError(error)) return t('errors.UNKNOWN')
  if (error.problem?.code === 'TOO_MANY_ATTEMPTS' && error.retryAfter) {
    return t('errors.TOO_MANY_ATTEMPTS_WAIT', { count: error.retryAfter })
  }
  return t(errorKey(error))
}
