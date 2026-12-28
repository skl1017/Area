// Local login, outside React: validation of the form values and the translation
// of an API error. The screen only displays what this module decides.

import { login } from '@area/shared/api/auth'
import type { ApiClients } from '@area/shared/api/client'
import { type ErrorKey, errorKey, isApiError } from '@area/shared/api/problem'
import {
  type FieldMessage,
  fieldMessage,
  type LoginValues,
  loginSchema,
} from '@area/shared/validation'

export type LoginDraft = { email: string; password: string }

export type FieldErrors = Partial<Record<keyof LoginDraft, FieldMessage>>

export type ValidationResult =
  { ok: true; values: LoginValues } | { ok: false; errors: FieldErrors }

// Checks the values with the shared schema, before any request. Each field gets
// at most one message: an i18n key, translated by the screen.
export function validateLogin(draft: LoginDraft): ValidationResult {
  const parsed = loginSchema.safeParse(draft)
  if (parsed.success) return { ok: true, values: parsed.data }

  const errors: FieldErrors = {}
  for (const issue of parsed.error.issues) {
    const field = issue.path[0]
    if ((field !== 'email' && field !== 'password') || errors[field] !== undefined) continue
    errors[field] = fieldMessage(issue.message)
  }
  return { ok: false, errors }
}

export type SignInOutcome = { status: 'signedIn' } | { status: 'invalid'; errors: FieldErrors }

// Validates, then logs in. The tokens are stored by `login` (session.saveTokens).
// Rejects with an ApiError when the server refuses the credentials or cannot be reached.
export async function signIn(api: ApiClients, draft: LoginDraft): Promise<SignInOutcome> {
  const result = validateLogin(draft)
  if (!result.ok) return { status: 'invalid', errors: result.errors }
  await login(api, result.values)
  return { status: 'signedIn' }
}

// i18n key of a failed login. Anything that is not an API error is unexpected.
export function loginErrorKey(error: unknown): ErrorKey {
  return isApiError(error) ? errorKey(error) : 'errors.UNKNOWN'
}

// The password was right but the address is not confirmed: offer a new e-mail.
export function isUnverified(error: unknown): boolean {
  return isApiError(error) && error.problem?.code === 'EMAIL_NOT_VERIFIED'
}
