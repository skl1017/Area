import { WEBHOOK_NAME_MAX, WEBHOOK_SECRET_MAX, WEBHOOK_SECRET_MIN } from '@area/shared/validation'
import type { TFunction } from 'i18next'
import { firstErrorMessage } from '@/lib/forms'

export function webhookFieldError(t: TFunction, errors: readonly unknown[]): string | undefined {
  const message = firstErrorMessage(errors)
  if (!message) return undefined
  return t(message as never, {
    min: WEBHOOK_SECRET_MIN,
    max: WEBHOOK_SECRET_MAX,
    nameMax: WEBHOOK_NAME_MAX,
  })
}
