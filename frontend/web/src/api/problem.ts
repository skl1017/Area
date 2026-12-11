import type { components } from './generated/auth'

export type Problem = components['schemas']['Problem']

// Every failed API call ends as an ApiError: `problem` is the RFC 9457 body
// sent by the server, or null when the server could not be reached.
export class ApiError extends Error {
  readonly problem: Problem | null
  // Seconds to wait, from the Retry-After header of a 429.
  readonly retryAfter: number | null

  constructor(problem: Problem | null, retryAfter: number | null = null) {
    super(problem?.code ?? 'NETWORK')
    this.name = 'ApiError'
    this.problem = problem
    this.retryAfter = retryAfter
  }
}

type Result<Data> = { data?: Data; error?: Problem; response: Response }

// Runs an openapi-fetch call: returns its data, or throws an ApiError.
export async function send<Data>(call: () => Promise<Result<Data>>): Promise<Data> {
  let result: Result<Data>
  try {
    result = await call()
  } catch {
    throw new ApiError(null)
  }
  const { data, error, response } = result
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('Retry-After')) || null
    throw new ApiError(error ?? null, retryAfter)
  }
  return data as Data
}

// Codes this client knows how to explain (i18n key `errors.<code>`). Any
// other code falls back to `errors.UNKNOWN`.
const KNOWN_CODES = [
  'EMAIL_NOT_VERIFIED',
  'EMAIL_TAKEN',
  'INVALID_CREDENTIALS',
  'INVALID_TOKEN',
  'REDIRECT_URI_NOT_ALLOWED',
  'SERVICE_NOT_FOUND',
  'TOO_MANY_ATTEMPTS',
  'VALIDATION_FAILED',
] as const

type KnownCode = (typeof KNOWN_CODES)[number]

export type ErrorKey = `errors.${KnownCode | 'NETWORK' | 'UNKNOWN'}`

function isKnownCode(code: string): code is KnownCode {
  return (KNOWN_CODES as readonly string[]).includes(code)
}

// i18n key that explains an error to the user.
export function errorKey(error: ApiError): ErrorKey {
  if (!error.problem) return 'errors.NETWORK'
  const { code } = error.problem
  return isKnownCode(code) ? `errors.${code}` : 'errors.UNKNOWN'
}

// Request body fields named by a 422 (`body.email` → `email`).
export function invalidFields(error: ApiError): Set<string> {
  return new Set(
    (error.problem?.errors ?? [])
      .map((e) => e.location.split('.'))
      .filter((path) => path[0] === 'body' && path[1])
      .map((path) => path[1] as string),
  )
}
