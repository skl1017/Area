import { type ErrorKey, errorKey, isApiError } from '@area/shared/api/problem'

// i18n key that explains a failed call. Anything that is not an API error is unexpected.
export function apiErrorKey(error: unknown): ErrorKey {
  return isApiError(error) ? errorKey(error) : 'errors.UNKNOWN'
}
