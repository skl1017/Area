import type { ComponentProps } from 'react'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'

type TextFieldProps = {
  id: string
  label: string
  // Shown under the field and announced with it.
  hint?: string
  // Shown in addition to the hint; marks the field invalid.
  error?: string
} & Omit<ComponentProps<'input'>, 'id'>

// A labelled input whose hint and error are tied to it with aria-describedby,
// so screen readers read them when the field gets focus (WCAG 1.3.1, 3.3.1).
// The error is not an alert: after a submit the focus moves to the first
// invalid field, which reads it.
export function TextField({ id, label, hint, error, ...input }: TextFieldProps) {
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined

  return (
    <Field data-invalid={error ? true : undefined}>
      <FieldLabel htmlFor={id}>{label}</FieldLabel>
      <Input
        id={id}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...input}
      />
      {hint && <FieldDescription id={hintId}>{hint}</FieldDescription>}
      {error && (
        <FieldError id={errorId} role="none">
          {error}
        </FieldError>
      )}
    </Field>
  )
}
