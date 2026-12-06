import type { InputHTMLAttributes } from 'react'

type Props = {
  id: string
  label: string
  value: string
  onChange: (value: string) => void
  /** Shown under the field and announced with it. */
  hint?: string
  /** Replaces nothing: shown in addition to the hint, marks the field invalid. */
  error?: string
} & Pick<InputHTMLAttributes<HTMLInputElement>, 'type' | 'autoComplete' | 'required'>

// A labelled input whose hint and error are tied to it with aria-describedby,
// so screen readers read them when the field gets focus (WCAG 1.3.1, 3.3.1).
export function TextField({ id, label, value, onChange, hint, error, ...input }: Props) {
  const hintId = hint ? `${id}-hint` : undefined
  const errorId = error ? `${id}-error` : undefined
  const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined

  return (
    <div className="field">
      <label htmlFor={id}>{label}</label>
      <input
        id={id}
        name={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={describedBy}
        {...input}
      />
      {hint && (
        <p id={hintId} className="field-hint">
          {hint}
        </p>
      )}
      {error && (
        <p id={errorId} className="field-error">
          {error}
        </p>
      )}
    </div>
  )
}
