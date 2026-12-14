import { describe, expect, it } from 'vitest'
import { index as catalog } from '../test/fixtures'
import type { Draft, DraftNode } from './draft'
import { allowedReferences, templateScope } from './references'
import { canAddCondition, connect, connectError, freeBranches, validateDraft } from './rules'

const CONNECTION = '0193a6c4-6f2e-7c3a-9d41-2b7f0e1a5c10'

const trigger: DraftNode = {
  id: 'trigger',
  type: 'github.issue_opened',
  connectionId: CONNECTION,
  config: { repo: 'acme/api' },
}
const condition: DraftNode = {
  id: 'cond_1',
  type: 'core.condition',
  config: { left: '{{ trigger.labels }}', operator: 'contains', right: 'critical' },
}
const comment = (id: string, body = 'Seen {{ trigger.title }}'): DraftNode => ({
  id,
  type: 'github.comment_issue',
  connectionId: CONNECTION,
  config: { repo: 'acme/api', issueNumber: '{{ trigger.number }}', body },
})
const extract: DraftNode = {
  id: 'ai_1',
  type: 'core.extract',
  config: { text: '{{ trigger.title }}', fields: ['priority', 'team'] },
}

// trigger → cond_1 ─true→ node_1 → node_2
const valid: Draft = {
  name: 'Critical issue',
  nodes: [trigger, condition, comment('node_1'), comment('node_2', '{{ node_1.url }}')],
  edges: [
    { from: 'trigger', to: 'cond_1' },
    { from: 'cond_1', to: 'node_1', branch: 'true' },
    { from: 'node_1', to: 'node_2' },
  ],
}

const codes = (draft: Draft) =>
  validateDraft(draft, { catalog }).map((i) => `${i.code}@${i.nodeId}`)

describe('validateDraft', () => {
  it('accepts a valid workflow', () => {
    expect(validateDraft(valid, { catalog })).toEqual([])
  })

  it('finds the structural errors the server would return', () => {
    const draft: Draft = {
      name: '',
      nodes: [
        trigger,
        condition,
        { ...condition, id: 'cond_2' },
        comment('node_1'),
        { ...comment('node_9'), config: { repo: 'acme/api', issueNumber: '1', body: 'x' } },
      ],
      edges: [
        { from: 'trigger', to: 'cond_1' },
        { from: 'trigger', to: 'node_1' },
        { from: 'cond_1', to: 'cond_2', branch: 'true' },
        { from: 'cond_1', to: 'node_1' },
      ],
    }

    expect(codes(draft)).toEqual([
      'NAME_REQUIRED@null',
      'INVALID_BRANCH@cond_1',
      'MULTIPLE_SUCCESSORS@trigger',
      'MERGE@node_1',
      'UNREACHABLE_NODE@node_9',
      'TOO_MANY_CONDITIONS@cond_2',
      'CONDITION_IN_BRANCH@cond_2',
    ])
  })

  it('finds config, template and connection errors, placed on the input', () => {
    const draft: Draft = {
      ...valid,
      nodes: [
        { ...trigger, type: 'github.comment_issue' },
        { ...condition, config: { operator: 'between', extra: 1 } },
        { ...comment('node_1', '{{ node_2.url }}'), connectionId: undefined },
        comment('node_2', '{{ node_1.missing }}'),
      ],
    }

    expect(validateDraft(draft, { catalog })).toEqual(
      expect.arrayContaining([
        {
          code: 'NOT_A_TRIGGER',
          nodeId: 'trigger',
          field: 'type',
          inputKey: null,
          edgeIndex: null,
        },
        {
          code: 'INVALID_INPUT_TYPE',
          nodeId: 'cond_1',
          field: 'config',
          inputKey: 'operator',
          edgeIndex: null,
        },
        {
          code: 'UNKNOWN_INPUT',
          nodeId: 'cond_1',
          field: 'config',
          inputKey: 'extra',
          edgeIndex: null,
        },
        {
          code: 'CONNECTION_REQUIRED',
          nodeId: 'node_1',
          field: 'connectionId',
          inputKey: null,
          edgeIndex: null,
        },
        {
          code: 'TEMPLATE_NOT_ANCESTOR',
          nodeId: 'node_1',
          field: 'config',
          inputKey: 'body',
          edgeIndex: null,
        },
        {
          code: 'TEMPLATE_UNKNOWN_KEY',
          nodeId: 'node_2',
          field: 'config',
          inputKey: 'body',
          edgeIndex: null,
        },
      ]),
    )
  })

  it('reports a missing trigger, an unknown type and a cycle', () => {
    const draft: Draft = {
      name: 'w',
      nodes: [{ id: 'a', type: 'nope.nope', config: {} }, comment('node_1'), comment('node_2')],
      edges: [
        { from: 'node_1', to: 'node_2' },
        { from: 'node_2', to: 'node_1' },
      ],
    }

    expect(codes(draft)).toEqual(
      expect.arrayContaining([
        'NO_TRIGGER@null',
        'UNKNOWN_NODE_TYPE@a',
        'CYCLE@node_1',
        'CYCLE@node_2',
      ]),
    )
  })
})

describe('connect', () => {
  const draft: Draft = {
    name: 'w',
    nodes: [trigger, condition, comment('node_1'), comment('node_2')],
    edges: [],
  }

  it('refuses the edges the engine refuses', () => {
    const linked = connect(draft, { catalog, from: 'trigger', to: 'node_1' })
    if (!linked.ok) throw new Error(linked.error)
    const next = linked.draft

    expect(connectError(next, { catalog, from: 'node_1', to: 'trigger' })).toBe('UNKNOWN_EDGE_END')
    expect(connectError(next, { catalog, from: 'node_1', to: 'node_1' })).toBe('CYCLE')
    expect(connectError(next, { catalog, from: 'node_2', to: 'node_1' })).toBe('MERGE')
    expect(connectError(next, { catalog, from: 'trigger', to: 'node_2' })).toBe(
      'MULTIPLE_SUCCESSORS',
    )
    expect(connectError(next, { catalog, from: 'node_1', to: 'node_2' })).toBeNull()
  })

  it('gives each edge leaving a condition a free branch', () => {
    let next = draft
    for (const to of ['node_1', 'node_2']) {
      const result = connect(next, { catalog, from: 'cond_1', to })
      if (!result.ok) throw new Error(result.error)
      next = result.draft
    }

    expect(next.edges.map((e) => e.branch)).toEqual(['true', 'false'])
    expect(freeBranches(next, 'cond_1')).toEqual([])
    expect(connectError(next, { catalog, from: 'cond_1', to: 'trigger' })).toBe('UNKNOWN_EDGE_END')
    expect(canAddCondition(next, { catalog })).toBe(false)
    expect(canAddCondition({ ...draft, nodes: [trigger] }, { catalog })).toBe(true)
  })
})

describe('references', () => {
  const draft: Draft = {
    name: 'w',
    nodes: [trigger, extract, comment('node_1')],
    edges: [
      { from: 'trigger', to: 'ai_1' },
      { from: 'ai_1', to: 'node_1' },
    ],
  }

  it('lists the outputs of the ancestors, nearest first, with dynamic keys', () => {
    const references = allowedReferences(draft, { catalog, nodeId: 'node_1' })

    expect(references.map((r) => r.template)).toEqual([
      '{{ ai_1.priority }}',
      '{{ ai_1.team }}',
      '{{ trigger.number }}',
      '{{ trigger.title }}',
      '{{ trigger.author }}',
      '{{ trigger.labels }}',
    ])
    expect(references.find((r) => r.key === 'author')?.acceptsPath).toBe(true)
    expect(references.find((r) => r.key === 'team')?.type).toBeNull()
    expect(allowedReferences(draft, { catalog, nodeId: 'trigger' })).toEqual([])
  })

  it('builds the scope validateTemplate checks against', () => {
    const scope = templateScope(draft, { catalog, nodeId: 'node_1' })

    expect([...scope.ancestors]).toEqual(['ai_1', 'trigger'])
    expect(scope.declared.get('ai_1')).toEqual(['priority', 'team'])
    expect(scope.objects.get('trigger')).toEqual(['author'])
  })
})
