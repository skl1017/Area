// Outside React: the translation of an error met when a workflow is switched on or off.

import type { ErrorKey } from '@area/shared/api/problem'
import { isApiError } from '@area/shared/api/problem'
import { apiErrorKey } from '../../lib/api-error'

export type ToggleErrorKey = 'workflows.needsUpdateError' | ErrorKey

// 409 WORKFLOW_NEEDS_UPDATE: the builder is web only, so the message points there.
export function toggleErrorKey(error: unknown): ToggleErrorKey {
  if (isApiError(error) && error.problem?.code === 'WORKFLOW_NEEDS_UPDATE') {
    return 'workflows.needsUpdateError'
  }
  return apiErrorKey(error)
}
