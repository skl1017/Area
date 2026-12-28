import { type FieldMessage, fieldMessage } from '@area/shared/validation'

// The i18n key of the first error of a TanStack Form field, checked by a
// shared zod schema.
export function fieldErrorKey(errors: readonly unknown[]): FieldMessage | undefined {
  const [first] = errors
  if (typeof first !== 'object' || first === null || !('message' in first)) return undefined
  return typeof first.message === 'string' ? fieldMessage(first.message) : undefined
}
