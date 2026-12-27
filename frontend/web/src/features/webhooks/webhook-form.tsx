import { invalidFields, isApiError } from '@area/shared/api/problem'
import type { Webhook, WebhookSource } from '@area/shared/api/types'
import {
  type WebhookCreateValues,
  type WebhookRenameValues,
  type WebhookReplaceSecretValues,
  webhookCreateSchema,
  webhookRenameSchema,
  webhookReplaceSecretSchema,
} from '@area/shared/validation'
import { revalidateLogic, useForm } from '@tanstack/react-form'
import { DicesIcon } from 'lucide-react'
import type { ReactNode, RefObject } from 'react'
import { useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Field, FieldDescription, FieldGroup } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { TextField } from '@/components/ui-kit/text-field'
import { webhookFieldError } from '@/features/webhooks/field-message'
import {
  useCreateWebhook,
  useSetWebhookSecret,
  useUpdateWebhook,
} from '@/features/webhooks/mutations'
import { apiErrorMessage } from '@/lib/api-error'
import { focusFirstInvalid } from '@/lib/forms'
import { generateWebhookSecret } from '@/lib/webhook-secret'

const SOURCES = ['github', 'linear', 'custom'] as const satisfies readonly WebhookSource[]

const CREATE_FIELDS = ['name', 'source', 'secret'] as const
const RENAME_FIELDS = ['name'] as const
const SECRET_FIELDS = ['secret'] as const

const NO_FIELDS: ReadonlySet<string> = new Set()

type CreateWebhookFormProps = {
  onCreated: (webhook: Webhook) => void
}

export function CreateWebhookForm({ onCreated }: CreateWebhookFormProps) {
  const { t } = useTranslation()
  const create = useCreateWebhook()
  const alertRef = useRef<HTMLDivElement>(null)

  const form = useForm({
    defaultValues: { name: '', source: 'github', secret: '' } as WebhookCreateValues,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: webhookCreateSchema },
    onSubmit: ({ value }) => {
      const secret = value.secret.trim()
      create.mutate(
        {
          name: value.name.trim(),
          source: value.source,
          ...(value.source !== 'custom' && secret !== '' ? { secret } : {}),
        },
        {
          onSuccess: onCreated,
          onError: () => alertRef.current?.focus(),
        },
      )
    },
    onSubmitInvalid: ({ formApi }) => focusFirstInvalid(formApi.state.fieldMeta, CREATE_FIELDS),
  })

  const serverInvalid =
    create.error && isApiError(create.error) ? invalidFields(create.error) : NO_FIELDS

  return (
    <WebhookFormShell
      alertRef={alertRef}
      error={create.error}
      form={form}
      isPending={create.isPending}
      submitLabel={t('webhooks.form.createSubmit')}
    >
      <form.Field name="name">
        {(field) => (
          <TextField
            id="name"
            name={field.name}
            label={t('webhooks.form.fields.name')}
            autoComplete="off"
            value={field.state.value}
            onBlur={field.handleBlur}
            onChange={(event) => field.handleChange(event.target.value)}
            error={
              serverInvalid.has('name')
                ? t('webhooks.form.fields.serverInvalid')
                : webhookFieldError(t, field.state.meta.errors)
            }
            required
          />
        )}
      </form.Field>
      <form.Field name="source">
        {(field) => (
          <Field>
            <label className="text-sm font-medium" htmlFor="source">
              {t('webhooks.form.fields.source')}
            </label>
            <NativeSelect
              id="source"
              className="w-full"
              value={field.state.value}
              onChange={(event) => {
                const next = event.target.value
                if (SOURCES.includes(next as WebhookSource)) {
                  field.handleChange(next as WebhookSource)
                  if (next === 'custom') form.setFieldValue('secret', '')
                }
              }}
            >
              {SOURCES.map((value) => (
                <NativeSelectOption key={value} value={value}>
                  {t(`webhooks.source.${value}`)}
                </NativeSelectOption>
              ))}
            </NativeSelect>
          </Field>
        )}
      </form.Field>
      <form.Subscribe selector={(state) => state.values.source}>
        {(source) =>
          source !== 'custom' ? (
            <form.Field name="secret">
              {(field) => (
                <Field>
                  <TextField
                    id="secret"
                    name={field.name}
                    label={t('webhooks.form.fields.secret')}
                    hint={t('webhooks.form.fields.secretHint')}
                    autoComplete="off"
                    value={field.state.value}
                    onBlur={field.handleBlur}
                    onChange={(event) => field.handleChange(event.target.value)}
                    error={
                      serverInvalid.has('secret')
                        ? t('webhooks.form.fields.serverInvalid')
                        : webhookFieldError(t, field.state.meta.errors)
                    }
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => field.handleChange(generateWebhookSecret())}
                  >
                    <DicesIcon data-icon="inline-start" aria-hidden="true" />
                    {t('webhooks.form.generateSecret')}
                  </Button>
                  <FieldDescription>{t('webhooks.form.fields.secretCopyWarning')}</FieldDescription>
                  <FieldDescription>
                    {t('webhooks.form.fields.secretOptionalSigned')}
                  </FieldDescription>
                </Field>
              )}
            </form.Field>
          ) : null
        }
      </form.Subscribe>
    </WebhookFormShell>
  )
}

type RenameWebhookFormProps = {
  webhook: Webhook
  onSaved: (webhook: Webhook) => void
}

export function RenameWebhookForm({ webhook, onSaved }: RenameWebhookFormProps) {
  const { t } = useTranslation()
  const update = useUpdateWebhook()
  const alertRef = useRef<HTMLDivElement>(null)

  const form = useForm({
    defaultValues: { name: webhook.name } satisfies WebhookRenameValues,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: webhookRenameSchema },
    onSubmit: ({ value }) =>
      update.mutate(
        { webhookId: webhook.id, input: { name: value.name.trim() } },
        { onSuccess: onSaved, onError: () => alertRef.current?.focus() },
      ),
    onSubmitInvalid: ({ formApi }) => focusFirstInvalid(formApi.state.fieldMeta, RENAME_FIELDS),
  })

  const serverInvalid =
    update.error && isApiError(update.error) ? invalidFields(update.error) : NO_FIELDS

  return (
    <WebhookFormShell
      alertRef={alertRef}
      error={update.error}
      form={form}
      isPending={update.isPending}
      submitLabel={t('webhooks.form.save')}
    >
      <form.Field name="name">
        {(field) => (
          <TextField
            id="name"
            name={field.name}
            label={t('webhooks.form.fields.name')}
            autoComplete="off"
            value={field.state.value}
            onBlur={field.handleBlur}
            onChange={(event) => field.handleChange(event.target.value)}
            error={
              serverInvalid.has('name')
                ? t('webhooks.form.fields.serverInvalid')
                : webhookFieldError(t, field.state.meta.errors)
            }
            required
          />
        )}
      </form.Field>
    </WebhookFormShell>
  )
}

type ReplaceSecretFormProps = {
  webhook: Webhook
  onSaved: (webhook: Webhook) => void
}

export function ReplaceWebhookSecretForm({ webhook, onSaved }: ReplaceSecretFormProps) {
  const { t } = useTranslation()
  const setSecret = useSetWebhookSecret()
  const alertRef = useRef<HTMLDivElement>(null)

  const form = useForm({
    defaultValues: { secret: '' } satisfies WebhookReplaceSecretValues,
    validationLogic: revalidateLogic(),
    validators: { onDynamic: webhookReplaceSecretSchema },
    onSubmit: ({ value }) =>
      setSecret.mutate(
        { webhookId: webhook.id, secret: value.secret.trim() },
        { onSuccess: onSaved, onError: () => alertRef.current?.focus() },
      ),
    onSubmitInvalid: ({ formApi }) => focusFirstInvalid(formApi.state.fieldMeta, SECRET_FIELDS),
  })

  const serverInvalid =
    setSecret.error && isApiError(setSecret.error) ? invalidFields(setSecret.error) : NO_FIELDS

  return (
    <WebhookFormShell
      alertRef={alertRef}
      error={setSecret.error}
      form={form}
      isPending={setSecret.isPending}
      submitLabel={t('webhooks.form.saveSecret')}
    >
      <form.Field name="secret">
        {(field) => (
          <Field>
            <TextField
              id="secret"
              name={field.name}
              label={t('webhooks.form.fields.secret')}
              hint={t('webhooks.form.fields.secretCopyWarning')}
              autoComplete="off"
              value={field.state.value}
              onBlur={field.handleBlur}
              onChange={(event) => field.handleChange(event.target.value)}
              error={
                serverInvalid.has('secret')
                  ? t('webhooks.form.fields.serverInvalid')
                  : webhookFieldError(t, field.state.meta.errors)
              }
              required
            />
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => field.handleChange(generateWebhookSecret())}
            >
              <DicesIcon data-icon="inline-start" aria-hidden="true" />
              {t('webhooks.form.generateSecret')}
            </Button>
          </Field>
        )}
      </form.Field>
    </WebhookFormShell>
  )
}

function WebhookFormShell({
  alertRef,
  error,
  form,
  isPending,
  submitLabel,
  children,
}: {
  alertRef: RefObject<HTMLDivElement | null>
  error: unknown
  form: { handleSubmit: () => Promise<void> }
  isPending: boolean
  submitLabel: string
  children: ReactNode
}) {
  const { t } = useTranslation()

  return (
    <form
      noValidate
      className="flex flex-col gap-5"
      onSubmit={(event) => {
        event.preventDefault()
        event.stopPropagation()
        void form.handleSubmit()
      }}
    >
      <FormAlert ref={alertRef} message={error ? apiErrorMessage(t, error) : undefined} />
      <FieldGroup>{children}</FieldGroup>
      <Button type="submit" disabled={isPending} className="w-full sm:w-auto">
        {isPending && <PendingIcon />}
        {submitLabel}
      </Button>
    </form>
  )
}
