import type { components as HookComponents } from './generated/hook'
import type { components } from './generated/workflow'

// The workflow contract's Problem is the widest one: its errors carry `nodeId`.
// Every other service sends a subset of it.
export type Problem = components['schemas']['Problem']
export type ProblemError = components['schemas']['ProblemError']
export type WebhookInUseProblem = HookComponents['schemas']['WebhookInUseProblem']

// Every failed API call ends as an ApiError: `problem` is the RFC 9457 body
// sent by the server, or null when the server could not be reached.
export class ApiError extends Error {
  readonly problem: Problem | null
  // HTTP status, or null when the server could not be reached.
  readonly status: number | null
  // Seconds to wait, from the Retry-After header of a 429 or a 503.
  readonly retryAfter: number | null

  constructor(
    problem: Problem | null,
    { status = problem?.status ?? null, retryAfter = null, cause }: ApiErrorDetails = {},
  ) {
    super(problem?.code ?? (status === null ? 'NETWORK' : `HTTP_${status}`), { cause })
    this.name = 'ApiError'
    this.problem = problem
    this.status = status
    this.retryAfter = retryAfter
  }
}

export type ApiErrorDetails = {
  status?: number | null
  retryAfter?: number | null
  cause?: unknown
}

type Result<Data> = { data?: Data; error?: Problem; response: Response }

function isProblem(value: unknown): value is Problem {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    typeof value.code === 'string' &&
    'status' in value &&
    typeof value.status === 'number'
  )
}

// Runs an openapi-fetch call: returns its data, or throws an ApiError.
export async function send<Data>(call: () => Promise<Result<Data>>): Promise<Data> {
  let result: Result<Data>
  try {
    result = await call()
  } catch (cause) {
    console.error('API call failed before any answer', cause)
    throw new ApiError(null, { cause })
  }
  const { data, error, response } = result
  if (!response.ok) {
    const retryAfter = Number(response.headers.get('Retry-After')) || null
    throw new ApiError(isProblem(error) ? error : null, { status: response.status, retryAfter })
  }
  // openapi-fetch leaves `data` undefined for an empty body (204, 202).
  return data as Data
}

// Codes this client knows how to explain (i18n key `errors.<code>`). Any
// other code falls back to `errors.UNKNOWN`.
export const KNOWN_CODES = [
  'CATALOG_UNAVAILABLE',
  'EMAIL_NOT_VERIFIED',
  'EMAIL_TAKEN',
  'INVALID_CREDENTIALS',
  'INVALID_GRANT',
  'INVALID_TOKEN',
  'NOT_FOUND',
  'PROVIDER_NOT_CONFIGURED',
  'PROVIDER_UNAVAILABLE',
  'REDIRECT_URI_NOT_ALLOWED',
  'SERVICE_NOT_FOUND',
  'TOO_MANY_ATTEMPTS',
  'UNAUTHORIZED',
  'VALIDATION_FAILED',
  'WORKFLOW_INVALID',
  'WORKFLOW_NEEDS_UPDATE',
  'WEBHOOK_IN_USE',
] as const

export type KnownCode = (typeof KNOWN_CODES)[number]

export type ErrorKey = `errors.${KnownCode | 'NETWORK' | 'UNKNOWN'}`

function isKnownCode(code: string): code is KnownCode {
  return (KNOWN_CODES as readonly string[]).includes(code)
}

// i18n key that explains an error to the user. An answer without a Problem
// body (a gateway error page) is unexpected; no answer at all is a network error.
export function errorKey(error: ApiError): ErrorKey {
  if (!error.problem) return error.status === null ? 'errors.NETWORK' : 'errors.UNKNOWN'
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

export function isApiError(error: unknown): error is ApiError {
  return error instanceof ApiError
}

function isWebhookInUseProblem(value: unknown): value is WebhookInUseProblem {
  return (
    typeof value === 'object' &&
    value !== null &&
    'code' in value &&
    value.code === 'WEBHOOK_IN_USE' &&
    'workflowIds' in value &&
    Array.isArray(value.workflowIds) &&
    value.workflowIds.every((id) => typeof id === 'string')
  )
}

export function isWebhookInUseError(
  error: ApiError,
): error is ApiError & { problem: WebhookInUseProblem } {
  return isWebhookInUseProblem(error.problem)
}

// 409 when delete is refused while enabled workflows still reference the webhook.
export function webhookInUseWorkflowIds(error: ApiError): string[] | null {
  return isWebhookInUseError(error) ? error.problem.workflowIds : null
}
