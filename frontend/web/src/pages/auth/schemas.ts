// Form schemas mirroring the contract (RegisterInput, LoginInput), so errors
// are shown in the app's language before any request. The server still
// validates everything. Messages are i18n keys, translated when displayed.
import { z } from 'zod'

export const PASSWORD_MIN = 12
export const PASSWORD_MAX = 128

const FIELD_MESSAGES = [
  'auth.fields.emailInvalid',
  'auth.fields.passwordInvalid',
  'auth.fields.passwordRequired',
  'auth.fields.confirmMismatch',
] as const

export type FieldMessage = (typeof FIELD_MESSAGES)[number]

// The i18n key of a field error, or undefined when the field is valid.
export function fieldMessage(message: string | undefined): FieldMessage | undefined {
  return FIELD_MESSAGES.find((key) => key === message)
}

const email = z.email({ message: 'auth.fields.emailInvalid' }).max(254, 'auth.fields.emailInvalid')

export const registerSchema = z
  .object({
    email,
    password: z
      .string()
      .min(PASSWORD_MIN, 'auth.fields.passwordInvalid')
      .max(PASSWORD_MAX, 'auth.fields.passwordInvalid'),
    confirm: z.string(),
  })
  .refine((values) => values.confirm === values.password, {
    path: ['confirm'],
    message: 'auth.fields.confirmMismatch',
  })

export type RegisterValues = z.infer<typeof registerSchema>

export const loginSchema = z.object({
  email,
  password: z.string().min(1, 'auth.fields.passwordRequired'),
})

export type LoginValues = z.infer<typeof loginSchema>

// Where to go after login: only a path of this site, never another origin.
// `//evil.example` and `/\evil.example` are both read as another host by
// browsers, so they are refused too.
const internalPath = z
  .string()
  .startsWith('/')
  .refine((path) => !path.startsWith('//') && !path.startsWith('/\\'))

export function safeNext(next: string | null): string {
  const result = internalPath.safeParse(next)
  return result.success ? result.data : '/'
}
