// Zod schemas derived from the catalog inputs of a node, for the builder's
// forms. They apply the same reading of values as workflow/config: each issue
// message is a WORKFLOW_INVALID code, translated as `workflowErrors.<code>`.
import { z } from 'zod'
import type { CatalogInput, CatalogNode, Config } from '../api/types'
import { configErrors, inputError } from '../workflow/config'
import type { TemplateScope } from '../workflow/template'

// One input value. Without a scope, references are checked for syntax only.
export function inputSchema(input: CatalogInput, scope?: TemplateScope) {
  return z.unknown().superRefine((value, ctx) => {
    const code = inputError(input, value, scope)
    if (code) ctx.addIssue({ code: 'custom', message: code, input: value })
  })
}

// A whole config, issues placed on the input key.
export function configSchema(node: CatalogNode, scope?: TemplateScope) {
  return z.record(z.string(), z.unknown()).superRefine((config: Config, ctx) => {
    for (const error of configErrors(node, config, scope)) {
      ctx.addIssue({
        code: 'custom',
        message: error.code,
        path: [error.key],
        input: config[error.key],
      })
    }
  })
}
