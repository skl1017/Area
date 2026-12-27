import type { CatalogInput } from '@area/shared/api/types'
import { workflowErrorKey } from '@area/shared/i18n'
import { PlusIcon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldError, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { ResponsiveModal } from '@/components/ui-kit/responsive-modal'
import { TriggerSkeleton } from '@/components/ui-kit/skeletons'
import { TextLink } from '@/components/ui-kit/text-link'
import { useBuilder } from '@/features/builder/builder-context'
import { inputId } from '@/features/builder/dom-ids'
import { CreateWebhookForm } from '@/features/webhooks/webhook-form'

type WebhookFieldProps = {
  nodeId: string
  nodeIndex: number
  input: CatalogInput
  fieldLabel: string
}

// The inbound webhook a trigger listens to. The list comes from hook-service;
// missing ids stay selectable with a warning. Creation opens in a modal so
// an unsaved draft is not left.
export function WebhookField({ nodeId, nodeIndex, input, fieldLabel }: WebhookFieldProps) {
  const { t } = useTranslation()
  const { form, webhooks, issues, clientIssues, dismissServerIssues } = useBuilder()
  const id = inputId(nodeId, input.key)
  const [createOpen, setCreateOpen] = useState(false)

  return (
    <form.Field name={`nodes[${nodeIndex}].config.${input.key}`}>
      {(field) => {
        if (webhooks === undefined) {
          return (
            <Field>
              <FieldLabel htmlFor={id}>{fieldLabel}</FieldLabel>
              <TriggerSkeleton />
            </Field>
          )
        }

        const touched = field.state.meta.isTouched || field.state.meta.isBlurred
        const issue =
          issues.ofField(nodeId, 'config', input.key) ??
          (touched ? clientIssues.ofField(nodeId, 'config', input.key) : undefined)
        const value = typeof field.state.value === 'string' ? field.state.value : ''
        const selected = webhooks.find((webhook) => webhook.id === value)
        const missing = value !== '' && selected === undefined
        const error = issue ? t(workflowErrorKey(issue.code)) : undefined
        const hintId = `${id}-hint`
        const errorId = `${id}-error`

        const change = (next: string | undefined) => {
          field.handleChange(next)
          dismissServerIssues(nodeId, 'config', input.key)
        }

        return (
          <>
            <Field data-invalid={error ? true : undefined}>
              <div className="flex flex-wrap items-end justify-between gap-2">
                <FieldLabel htmlFor={id}>
                  {fieldLabel}
                  {input.required && (
                    <span className="font-normal text-muted-foreground">
                      {' '}
                      {t('builder.fields.required')}
                    </span>
                  )}
                </FieldLabel>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setCreateOpen(true)}
                >
                  <PlusIcon data-icon="inline-start" aria-hidden="true" />
                  {t('builder.webhook.create')}
                </Button>
              </div>
              <NativeSelect
                id={id}
                className="w-full"
                aria-invalid={error ? true : undefined}
                aria-describedby={[hintId, error && errorId].filter(Boolean).join(' ') || undefined}
                aria-required={input.required || undefined}
                value={value}
                onBlur={field.handleBlur}
                onChange={(event) =>
                  change(event.target.value === '' ? undefined : event.target.value)
                }
              >
                <NativeSelectOption value="">{t('builder.fields.choose')}</NativeSelectOption>
                {missing && (
                  <NativeSelectOption value={value}>
                    {t('builder.webhook.missing', { id: value })}
                  </NativeSelectOption>
                )}
                {webhooks.map((webhook) => (
                  <NativeSelectOption key={webhook.id} value={webhook.id}>
                    {webhook.name}
                  </NativeSelectOption>
                ))}
              </NativeSelect>
              <FieldDescription id={hintId}>
                {webhooks.length === 0
                  ? t('builder.webhook.none')
                  : missing
                    ? t('builder.webhook.missingHint')
                    : t('builder.webhook.hint')}{' '}
                <TextLink to="/webhooks">{t('builder.webhook.manage')}</TextLink>
              </FieldDescription>
              {error && (
                <FieldError id={errorId} role="none">
                  {error}
                </FieldError>
              )}
            </Field>

            <ResponsiveModal
              open={createOpen}
              onOpenChange={setCreateOpen}
              title={t('webhooks.form.createTitle')}
            >
              <CreateWebhookForm
                onCreated={(webhook) => {
                  change(webhook.id)
                  setCreateOpen(false)
                }}
              />
            </ResponsiveModal>
          </>
        )
      }}
    </form.Field>
  )
}
