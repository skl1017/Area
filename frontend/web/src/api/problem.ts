import type { components } from './generated/auth'

export type Problem = components['schemas']['Problem']

// Codes this client knows how to explain (i18n key `errors.<code>`). Any
// other code falls back to `errors.UNKNOWN`.
const KNOWN_CODES = [
  'EMAIL_NOT_VERIFIED',
  'EMAIL_TAKEN',
  'INVALID_CREDENTIALS',
  'INVALID_TOKEN',
  'TOO_MANY_ATTEMPTS',
  'VALIDATION_FAILED',
] as const

export type ErrorKey = `errors.${(typeof KNOWN_CODES)[number] | 'NETWORK' | 'UNKNOWN'}`

export function isProblem(value: unknown): value is Problem {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { code?: unknown }).code === 'string'
  )
}

// i18n key of an error: a Problem from the API, or anything thrown by fetch
// (network failure, gateway down).
export function errorKey(error: unknown): ErrorKey {
  if (!isProblem(error)) return 'errors.NETWORK'
  const known = (KNOWN_CODES as readonly string[]).includes(error.code)
  return known ? (`errors.${error.code}` as ErrorKey) : 'errors.UNKNOWN'
}

// Request body fields named by a 422 (`body.email` → `email`).
export function invalidFields(error: unknown): Set<string> {
  if (!isProblem(error)) return new Set()
  return new Set(
    (error.errors ?? [])
      .map((e) => e.location.split('.'))
      .filter((path) => path[0] === 'body' && path[1])
      .map((path) => path[1] as string),
  )
}
