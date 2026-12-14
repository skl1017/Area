// Helpers for TanStack Form fields rendered with components/ui-kit/text-field.

function hasMessage(value: unknown): value is { message: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    'message' in value &&
    typeof value.message === 'string'
  )
}

// The message of the first error of a field: a string returned by a validator
// or the `message` of a Standard Schema (zod) issue.
export function firstErrorMessage(errors: readonly unknown[]): string | undefined {
  const [first] = errors
  if (typeof first === 'string') return first
  return hasMessage(first) ? first.message : undefined
}

// After a refused submit, moves the focus to the first invalid field, in the
// order of the form. Each field's input has its name as id.
export function focusFirstInvalid(
  fieldMeta: Readonly<Record<string, { errors: readonly unknown[] } | undefined>>,
  order: readonly string[],
): void {
  const name = order.find((field) => (fieldMeta[field]?.errors.length ?? 0) > 0)
  if (name) document.getElementById(name)?.focus()
}
