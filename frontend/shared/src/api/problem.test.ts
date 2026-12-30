import { describe, expect, it } from 'vitest'
import { problem } from '../test/http'
import {
  ApiError,
  errorKey,
  invalidFields,
  send,
  type WebhookInUseProblem,
  webhookInUseWorkflowIds,
} from './problem'

function result(response: Response, error?: unknown) {
  return async () => ({ response, error: error as never })
}

describe('send', () => {
  it('returns the data of a successful call', async () => {
    await expect(
      send(async () => ({ data: { ok: 1 }, response: new Response(null) })),
    ).resolves.toEqual({ ok: 1 })
  })

  it('throws the Problem with the status and Retry-After', async () => {
    const response = problem(429, 'TOO_MANY_ATTEMPTS')
    response.headers.set('Retry-After', '7')
    const body = await response.clone().json()

    const error = await send(result(response, body)).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      status: 429,
      retryAfter: 7,
      problem: { code: 'TOO_MANY_ATTEMPTS' },
    })
  })

  it('throws a network error when the server cannot be reached', async () => {
    const error = await send(() => Promise.reject(new TypeError('Failed to fetch'))).catch(
      (e: unknown) => e,
    )

    expect(error).toMatchObject({ problem: null, status: null, message: 'NETWORK' })
  })

  it('uses the HTTP status in the message when a non-Problem response is returned', async () => {
    const response = new Response(null, { status: 404 })
    const error = await send(result(response)).catch((e: unknown) => e)

    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({ problem: null, status: 404, message: 'HTTP_404' })
  })
})

describe('errorKey', () => {
  it('explains known codes, and falls back for the others', () => {
    const problemOf = (code: string) => ({ type: '/', title: code, status: 400, code })

    expect(errorKey(new ApiError(problemOf('EMAIL_TAKEN')))).toBe('errors.EMAIL_TAKEN')
    expect(errorKey(new ApiError(problemOf('WEBHOOK_IN_USE')))).toBe('errors.WEBHOOK_IN_USE')
    expect(errorKey(new ApiError(problemOf('SOMETHING_NEW')))).toBe('errors.UNKNOWN')
    expect(errorKey(new ApiError(null))).toBe('errors.NETWORK')
    expect(errorKey(new ApiError(null, { status: 502 }))).toBe('errors.UNKNOWN')
  })
})

describe('webhookInUseWorkflowIds', () => {
  it('returns workflow ids for WEBHOOK_IN_USE', () => {
    const problemBody: WebhookInUseProblem = {
      type: '/problems/webhook-in-use',
      title: 'Webhook in use',
      status: 409,
      code: 'WEBHOOK_IN_USE',
      workflowIds: ['11111111-1111-4111-8111-111111111111'],
    }
    const error = new ApiError(problemBody)

    expect(webhookInUseWorkflowIds(error)).toEqual(['11111111-1111-4111-8111-111111111111'])
  })

  it('returns null for other errors', () => {
    expect(
      webhookInUseWorkflowIds(
        new ApiError({ type: '/', title: '', status: 404, code: 'NOT_FOUND' }),
      ),
    ).toBeNull()
  })
})

describe('invalidFields', () => {
  it('lists the body fields named by a 422', () => {
    const error = new ApiError({
      type: '/',
      title: 'VALIDATION_FAILED',
      status: 422,
      code: 'VALIDATION_FAILED',
      errors: [
        { location: 'body.email', code: 'FORMAT', message: '' },
        { location: 'query.redirectUri', code: 'FORMAT', message: '' },
      ],
    })

    expect(invalidFields(error)).toEqual(new Set(['email']))
  })
})
