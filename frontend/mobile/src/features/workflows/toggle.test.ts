import { ApiError } from '@area/shared/api/problem'
import { describe, expect, it } from 'vitest'
import { toggleErrorKey } from './toggle'

describe('toggleErrorKey', () => {
  it('explains a workflow that needs an update by pointing to the web client', () => {
    const error = new ApiError({
      type: '/problems/workflow-needs-update',
      title: 'x',
      status: 409,
      code: 'WORKFLOW_NEEDS_UPDATE',
    })

    expect(toggleErrorKey(error)).toBe('workflows.needsUpdateError')
  })

  it('translates the other API errors, and anything unexpected', () => {
    const offline = new ApiError(null)
    const refused = new ApiError({
      type: '/problems/x',
      title: 'x',
      status: 404,
      code: 'NOT_FOUND',
    })

    expect(toggleErrorKey(offline)).toBe('errors.NETWORK')
    expect(toggleErrorKey(refused)).toBe('errors.NOT_FOUND')
    expect(toggleErrorKey(new Error('boom'))).toBe('errors.UNKNOWN')
  })
})
