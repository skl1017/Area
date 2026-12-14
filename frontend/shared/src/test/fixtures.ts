// Test data shaped like the catalog the Worker announces
// (backend/shared-node/nodes/testdata/catalog.json), plus a dynamicOutputs
// node and an object output.
import { indexCatalog } from '../api/catalog'
import type { Catalog, CatalogInput, Run, TokenPair } from '../api/types'

function input(key: string, overrides: Partial<CatalogInput> = {}): CatalogInput {
  return {
    key,
    type: 'string',
    required: false,
    templatable: true,
    secret: false,
    labelKey: `test.${key}`,
    hasOptions: false,
    ...overrides,
  }
}

export const catalog: Catalog = {
  schemaVersion: '1.0',
  catalogHash: `sha256:${'0'.repeat(64)}`,
  services: [
    {
      id: 'core',
      nameKey: 'services.core.name',
      auth: { type: 'none', scopes: [] },
      nodes: [
        {
          type: 'core.condition',
          kind: 'condition',
          version: 1,
          cardinality: 'one',
          nameKey: 'core.condition.name',
          descriptionKey: 'core.condition.description',
          inputs: [
            input('left'),
            input('operator', {
              required: true,
              templatable: false,
              options: [
                { value: 'eq', labelKey: 'core.condition.operator.eq' },
                { value: 'contains', labelKey: 'core.condition.operator.contains' },
              ],
            }),
            input('right'),
          ],
          outputs: [],
        },
        {
          type: 'core.extract',
          kind: 'reaction',
          version: 1,
          cardinality: 'one',
          nameKey: 'core.extract.name',
          descriptionKey: 'core.extract.description',
          inputs: [
            input('text', { required: true }),
            input('fields', {
              type: 'array',
              required: true,
              templatable: false,
              outputKeys: true,
            }),
          ],
          outputs: [],
          dynamicOutputs: true,
        },
      ],
    },
    {
      id: 'github',
      nameKey: 'services.github.name',
      auth: { type: 'oauth2', scopes: ['repo'] },
      nodes: [
        {
          type: 'github.issue_opened',
          kind: 'trigger',
          version: 1,
          cardinality: 'one',
          requires: { connection: 'github', scopes: ['repo'] },
          nameKey: 'github.issue_opened.name',
          descriptionKey: 'github.issue_opened.description',
          inputs: [
            input('repo', {
              required: true,
              templatable: false,
              pattern: '^[^/]+/[^/]+$',
            }),
          ],
          outputs: [
            { key: 'number', type: 'number', labelKey: 'github.issue_opened.number' },
            { key: 'title', type: 'string', labelKey: 'github.issue_opened.title' },
            { key: 'author', type: 'object', labelKey: 'github.issue_opened.author' },
            { key: 'labels', type: 'array', labelKey: 'github.issue_opened.labels' },
          ],
        },
        {
          type: 'github.comment_issue',
          kind: 'reaction',
          version: 1,
          cardinality: 'one',
          requires: { connection: 'github', scopes: ['repo'] },
          nameKey: 'github.comment_issue.name',
          descriptionKey: 'github.comment_issue.description',
          inputs: [
            input('repo', { required: true, pattern: '^[^/]+/[^/]+$' }),
            input('issueNumber', { type: 'number', required: true }),
            input('body', { required: true }),
            input('locked', { type: 'boolean', templatable: false }),
          ],
          outputs: [{ key: 'url', type: 'url', labelKey: 'github.comment_issue.url' }],
        },
      ],
    },
    {
      id: 'telegram',
      nameKey: 'services.telegram.name',
      // An auth type added after this client: the service is ignored.
      auth: { type: 'deep_link' as 'none', scopes: [] },
      nodes: [],
    },
  ],
}

export const index = indexCatalog(catalog)

export function tokenPair(n = 1): TokenPair {
  return {
    accessToken: `access-${n}`,
    tokenType: 'Bearer',
    expiresIn: 900,
    refreshToken: `refresh-${n}`,
    refreshExpiresIn: 2592000,
  }
}

export function run(overrides: Partial<Run> = {}): Run {
  return {
    id: '0193a6c4-0000-7000-8000-000000000001',
    workflowId: '0193a6c4-0000-7000-8000-000000000002',
    workflowVersion: 1,
    mode: 'test',
    status: 'running',
    triggerEventKey: null,
    createdAt: '2026-12-14T10:00:00Z',
    startedAt: '2026-12-14T10:00:01Z',
    finishedAt: null,
    durationMs: null,
    error: null,
    steps: [],
    ...overrides,
  }
}
