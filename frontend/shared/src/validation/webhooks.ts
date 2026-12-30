// Client-side checks aligned with WebhookCreateInput / WebhookUpdateInput.
import { z } from 'zod'

export const WEBHOOK_NAME_MAX = 128
export const WEBHOOK_SECRET_MIN = 16
export const WEBHOOK_SECRET_MAX = 256

const name = z
  .string()
  .trim()
  .min(1, 'webhooks.form.fields.nameRequired')
  .max(WEBHOOK_NAME_MAX, 'webhooks.form.fields.nameTooLong')

const secret = z
  .string()
  .min(WEBHOOK_SECRET_MIN, 'webhooks.form.fields.secretLength')
  .max(WEBHOOK_SECRET_MAX, 'webhooks.form.fields.secretLength')

const source = z.enum(['github', 'linear', 'custom'], {
  message: 'webhooks.form.fields.sourceRequired',
})

export const webhookRenameSchema = z.object({ name })

export type WebhookRenameValues = z.infer<typeof webhookRenameSchema>

export const webhookReplaceSecretSchema = z.object({ secret })

export type WebhookReplaceSecretValues = z.infer<typeof webhookReplaceSecretSchema>

export const webhookCreateSchema = z
  .object({
    name,
    source,
    secret: z.string(),
  })
  .superRefine((values, ctx) => {
    if (values.source === 'custom') {
      if (values.secret.trim() !== '') {
        ctx.addIssue({
          code: 'custom',
          path: ['secret'],
          message: 'webhooks.form.fields.secretNotForCustom',
        })
      }
      return
    }
    const trimmed = values.secret.trim()
    if (trimmed === '') return
    const parsed = secret.safeParse(trimmed)
    if (!parsed.success) {
      ctx.addIssue({
        code: 'custom',
        path: ['secret'],
        message: 'webhooks.form.fields.secretLength',
      })
    }
  })

export type WebhookCreateValues = z.infer<typeof webhookCreateSchema>
