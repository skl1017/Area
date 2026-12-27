import type { CatalogInput } from '@area/shared/api/types'
import { workflowErrorKey } from '@area/shared/i18n'
import type { WorkflowIssue } from '@area/shared/workflow'
import { type ReactNode, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Checkbox } from '@/components/ui/checkbox'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { Input } from '@/components/ui/input'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { useBuilder } from '@/features/builder/builder-context'
import { inputId } from '@/features/builder/dom-ids'
import { ReferencePicker } from '@/features/builder/reference-picker'
import { WebhookField } from '@/features/builder/webhook-field'

// How an input is edited, from its catalog description only: no node or
// service has code of its own. A type this client does not know is text.
export type InputControl = 'webhook' | 'select' | 'keys' | 'checkbox' | 'number' | 'text'

export function inputControlOf(input: CatalogInput): InputControl {
  if (input.resource === 'webhook') return 'webhook'
  if (input.options && input.options.length > 0) return 'select'
  if (input.outputKeys) return 'keys'
  if (input.templatable) return 'text'
  if (input.type === 'boolean') return 'checkbox'
  if (input.type === 'number') return 'number'
  return 'text'
}

// A value as the text of an input. Values from a saved workflow may be numbers
// or booleans where the input also accepts references.
function toText(value: unknown): string {
  if (value === undefined || value === null) return ''
  if (typeof value === 'string') return value
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  return JSON.stringify(value)
}

// `outputKeys`: names separated by commas or spaces.
function parseKeys(text: string): string[] | undefined {
  const keys = text.split(/[\s,]+/).filter((key) => key !== '')
  return keys.length > 0 ? keys : undefined
}

const HINT_TYPES: readonly string[] = ['number', 'boolean', 'datetime', 'url', 'email']

type HintKey =
  | 'builder.fields.hint.number'
  | 'builder.fields.hint.boolean'
  | 'builder.fields.hint.datetime'
  | 'builder.fields.hint.url'
  | 'builder.fields.hint.email'

function isHintType(type: string): type is 'number' | 'boolean' | 'datetime' | 'url' | 'email' {
  return HINT_TYPES.includes(type)
}

type InputFieldProps = {
  nodeId: string
  // Position of the step in `draft.nodes`: the form path of its config.
  nodeIndex: number
  input: CatalogInput
}

// One input of a step, generated from the catalog.
export function InputField({ nodeId, nodeIndex, input }: InputFieldProps) {
  const { t } = useTranslation()
  const { form, label, issues, clientIssues, dismissServerIssues } = useBuilder()
  const id = inputId(nodeId, input.key)
  const control = inputControlOf(input)
  const fieldLabel = label(input.labelKey, input.key)

  if (control === 'webhook') {
    return (
      <WebhookField nodeId={nodeId} nodeIndex={nodeIndex} input={input} fieldLabel={fieldLabel} />
    )
  }

  const hints: string[] = []
  if (control === 'keys') hints.push(t('builder.fields.hint.keys'))
  else if (isHintType(input.type) && control === 'text') {
    const key: HintKey = `builder.fields.hint.${input.type}`
    hints.push(t(key))
  }
  if (input.pattern) hints.push(t('builder.fields.hint.pattern'))
  if (input.templatable) hints.push(t('builder.fields.hint.templatable'))
  if (input.secret) hints.push(t('builder.fields.hint.secret'))
  const hint = hints.join(' ')

  return (
    <form.Field name={`nodes[${nodeIndex}].config.${input.key}`}>
      {(field) => {
        const touched = field.state.meta.isTouched || field.state.meta.isBlurred
        const issue: WorkflowIssue | undefined =
          issues.ofField(nodeId, 'config', input.key) ??
          (touched ? clientIssues.ofField(nodeId, 'config', input.key) : undefined)
        const error = issue ? t(workflowErrorKey(issue.code)) : undefined
        const hintId = hint ? `${id}-hint` : undefined
        const errorId = error ? `${id}-error` : undefined
        const describedBy = [hintId, errorId].filter(Boolean).join(' ') || undefined
        const a11y = {
          id,
          'aria-invalid': error ? true : undefined,
          'aria-describedby': describedBy,
          'aria-required': input.required || undefined,
          onBlur: field.handleBlur,
        }
        const change = (value: unknown) => {
          field.handleChange(value)
          dismissServerIssues(nodeId, 'config', input.key)
        }
        const labelText = (
          <>
            {fieldLabel}
            {input.required && (
              <span className="font-normal text-muted-foreground">
                {' '}
                {t('builder.fields.required')}
              </span>
            )}
          </>
        )

        let body: ReactNode
        if (control === 'checkbox') {
          body = (
            <Field orientation="horizontal" data-invalid={error ? true : undefined}>
              <Checkbox
                {...a11y}
                checked={field.state.value === true}
                onCheckedChange={(checked) => change(checked === true)}
              />
              <FieldLabel htmlFor={id}>{labelText}</FieldLabel>
            </Field>
          )
        } else {
          const text = toText(field.state.value)
          body = (
            <Field data-invalid={error ? true : undefined}>
              <div className="flex flex-wrap items-end justify-between gap-2">
                <FieldLabel htmlFor={id}>{labelText}</FieldLabel>
                {control === 'text' && input.templatable && (
                  <ReferencePicker
                    nodeId={nodeId}
                    inputElementId={id}
                    inputLabel={fieldLabel}
                    text={text}
                    onChange={(next) => change(next === '' ? undefined : next)}
                  />
                )}
              </div>
              {control === 'select' && (
                <NativeSelect
                  {...a11y}
                  className="w-full"
                  value={text}
                  onChange={(event) =>
                    change(event.target.value === '' ? undefined : event.target.value)
                  }
                >
                  <NativeSelectOption value="">{t('builder.fields.choose')}</NativeSelectOption>
                  {(input.options ?? []).map((option) => (
                    <NativeSelectOption key={option.value} value={option.value}>
                      {label(option.labelKey, option.value)}
                    </NativeSelectOption>
                  ))}
                </NativeSelect>
              )}
              {control === 'keys' && (
                <KeysInput
                  {...a11y}
                  value={field.state.value}
                  onKeysChange={(keys) => change(keys)}
                />
              )}
              {control === 'number' && (
                <Input
                  {...a11y}
                  type="number"
                  value={text}
                  onChange={(event) => {
                    const raw = event.target.value
                    const number = Number(raw)
                    change(raw === '' ? undefined : Number.isFinite(number) ? number : raw)
                  }}
                />
              )}
              {control === 'text' && (
                <Input
                  {...a11y}
                  type={input.secret ? 'password' : 'text'}
                  autoComplete="off"
                  spellCheck={input.type === 'string'}
                  value={text}
                  onChange={(event) =>
                    change(event.target.value === '' ? undefined : event.target.value)
                  }
                />
              )}
            </Field>
          )
        }

        return (
          <div className="flex flex-col gap-1">
            {body}
            {hint && (
              <FieldDescription id={hintId} className="text-xs">
                {hint}
              </FieldDescription>
            )}
            {error && (
              <FieldError id={errorId} role="none">
                {error}
              </FieldError>
            )}
          </div>
        )
      }}
    </form.Field>
  )
}

type KeysInputProps = {
  id: string
  value: unknown
  onKeysChange: (keys: string[] | undefined) => void
  onBlur: () => void
  'aria-invalid'?: boolean
  'aria-describedby'?: string
  'aria-required'?: boolean
}

// Keeps what the user types (a trailing comma, a space) while the config
// holds the parsed list.
function KeysInput({ value, onKeysChange, ...input }: KeysInputProps) {
  const [text, setText] = useState(() =>
    Array.isArray(value) ? value.filter((key) => typeof key === 'string').join(', ') : '',
  )
  return (
    <Input
      {...input}
      autoComplete="off"
      spellCheck={false}
      value={text}
      onChange={(event) => {
        setText(event.target.value)
        onKeysChange(parseKeys(event.target.value))
      }}
    />
  )
}
