import { describe, expect, it } from 'vitest'
import { indexCatalog } from '../api/catalog'
import type { Catalog } from '../api/types'
import type { Draft } from './draft'
import { sampleReferences, webhookBodySources } from './references'

const WEBHOOK_ID = '0190b7a2-1c1e-7000-8000-000000000001'

const catalog: Catalog = {
  schemaVersion: '1.0',
  catalogHash: 'h',
  services: [
    {
      id: 'webhook',
      nameKey: 'services.webhook',
      auth: { type: 'none', scopes: [] },
      nodes: [
        {
          type: 'webhook.received',
          kind: 'trigger',
          version: 1,
          cardinality: 'one',
          nameKey: 'webhook.received.name',
          descriptionKey: 'webhook.received.description',
          inputs: [
            {
              key: 'webhookId',
              type: 'string',
              required: true,
              templatable: false,
              secret: false,
              labelKey: 'in.webhookId',
              hasOptions: false,
              resource: 'webhook',
            },
          ],
          outputs: [
            { key: 'event', type: 'string', labelKey: 'out.event' },
            { key: 'body', type: 'object', labelKey: 'out.body' },
          ],
        },
      ],
    },
  ],
}

const draft: Draft = {
  name: 'Hook',
  nodes: [
    {
      id: 'trigger',
      type: 'webhook.received',
      config: { webhookId: WEBHOOK_ID },
      position: { x: 0, y: 0 },
    },
    {
      id: 'node_1',
      type: 'core.echo',
      config: { message: '' },
      position: { x: 0, y: 200 },
    },
  ],
  edges: [{ from: 'trigger', to: 'node_1' }],
}

describe('webhook sample references', () => {
  const catalogIndex = indexCatalog(catalog)

  it('finds the webhook body source on the trigger', () => {
    expect(webhookBodySources(draft, { catalog: catalogIndex, nodeId: 'node_1' })).toEqual([
      { nodeId: 'trigger', bodyKey: 'body', webhookId: WEBHOOK_ID },
    ])
  })

  it('builds templates grouped by event', () => {
    const refs = sampleReferences(
      webhookBodySources(draft, { catalog: catalogIndex, nodeId: 'node_1' }),
      [{ event: 'issues.opened', body: { issue: { title: 'Fix' } } }],
    )

    expect(refs.map((r) => r.template)).toContain('{{ trigger.body.issue.title }}')
    expect(refs.find((r) => r.path === 'body.issue.title')?.preview).toBe('Fix')
  })

  it('includes indexed array paths in templates', () => {
    const refs = sampleReferences(
      webhookBodySources(draft, { catalog: catalogIndex, nodeId: 'node_1' }),
      [{ event: 'form.submit', body: { fields: [{ value: 'rayan@example.com' }] } }],
    )

    expect(refs.map((r) => r.template)).toContain('{{ trigger.body.fields[0].value }}')
  })
})
