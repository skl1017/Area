import { fieldMessage, PASSWORD_MAX, PASSWORD_MIN } from '@area/shared/validation'
import type { TFunction } from 'i18next'
import { firstErrorMessage } from '@/lib/forms'

// The translated error of an auth form field. The shared schemas carry i18n
// keys as messages (@area/shared/validation).
export function authFieldError(t: TFunction, errors: readonly unknown[]): string | undefined {
  const key = fieldMessage(firstErrorMessage(errors))
  return key && t(key, { min: PASSWORD_MIN, max: PASSWORD_MAX })
}
