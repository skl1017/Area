import type { ComponentProps } from 'react'

type Props = {
  id: string
  label: string
  /** Shown under the field and announced with it. */
  hint?: string
  /** Shown in addition to the hint, marks the field invalid. */
  error?: string
} & Omit<ComponentProps<'input'>, 'id'>

// A labelled input whose hint and error are tied to it with aria-describedby,
// so screen readers read them when the field gets focus (WCAG 1.3.1, 3.3.1).
// Takes the props of react-hook-form's `register(name)`, ref included.
export function TextField({ id, label, hint, error, ...input }: Props) {
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <input
        id={id}
        className="rounded border border-border p-2 aria-invalid:border-2 aria-invalid:border-danger"
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...input}
      />
      {hint && (
        <p id={hintId} className="text-sm">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="text-sm text-danger">
          {error}
        </p>
      )}
    </div>
  )
}
