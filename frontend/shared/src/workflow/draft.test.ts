import { describe, expect, it } from 'vitest'
import type { Workflow } from '../api/types'
import {
  addNode,
  type Draft,
  emptyDraft,
  fromWorkflow,
  isNodeId,
  nextNodeId,
  removeEdge,
  removeNode,
  toWorkflowInput,
  updateNode,
} from './draft'
import { ancestorsOf, descendantsOf, isOnCycle } from './graph'

const workflow: Workflow = {
  id: '0193a6c4-0000-7000-8000-00000000000a',
  name: 'Critical issue',
  enabled: false,
  version: 3,
  status: 'ready',
  trigger: {
    type: 'github.issue_opened',
    connectionId: '0193a6c4-6f2e-7c3a-9d41-2b7f0e1a5c10',
    config: { repo: 'acme/api' },
    position: { x: 0, y: 0 },
  },
  nodes: [
    {
      id: 'cond_1',
      type: 'core.condition',
      config: { left: '{{ trigger.labels }}', operator: 'contains', right: 'critical' },
    },
    { id: 'node_1', type: 'github.comment_issue', config: { body: 'Seen' } },
  ],
  edges: [
    { from: 'trigger', to: 'cond_1' },
    { from: 'cond_1', to: 'node_1', branch: 'true' },
  ],
  createdAt: '2026-12-14T10:00:00Z',
  updatedAt: '2026-12-14T10:00:00Z',
}

describe('draft', () => {
  it('converts a workflow to a draft and back without losing anything', () => {
    const draft = fromWorkflow(workflow)
    const result = toWorkflowInput(draft)

    expect(draft.nodes.map((n) => n.id)).toEqual(['trigger', 'cond_1', 'node_1'])
    expect(result).toEqual({
      ok: true,
      input: {
        name: workflow.name,
        trigger: workflow.trigger,
        nodes: workflow.nodes,
        edges: workflow.edges,
      },
    })
  })

  it('needs a trigger to become a WorkflowInput', () => {
    expect(toWorkflowInput(emptyDraft('w'))).toEqual({ ok: false, error: 'NO_TRIGGER' })
  })

  it('drops undefined config values and an empty connection', () => {
    const draft = addNode(emptyDraft('w'), {
      id: 'trigger',
      type: 'github.issue_opened',
      connectionId: '',
      config: { repo: 'acme/api', gone: undefined },
    })

    expect(toWorkflowInput(draft)).toEqual({
      ok: true,
      input: {
        name: 'w',
        trigger: { type: 'github.issue_opened', config: { repo: 'acme/api' } },
        nodes: [],
        edges: [],
      },
    })
  })

  it('edits nodes and edges without mutating the draft', () => {
    const draft = fromWorkflow(workflow)

    const renamed = updateNode(draft, 'node_1', (node) => ({ ...node, config: { body: 'x' } }))
    const removed = removeNode(draft, 'cond_1')
    const unlinked = removeEdge(draft, { from: 'trigger', to: 'cond_1' })

    expect(renamed.nodes[2]?.config).toEqual({ body: 'x' })
    expect(draft.nodes[2]?.config).toEqual({ body: 'Seen' })
    expect(removed.nodes.map((n) => n.id)).toEqual(['trigger', 'node_1'])
    expect(removed.edges).toEqual([])
    expect(unlinked.edges).toHaveLength(1)
  })

  it('gives free node ids', () => {
    const draft: Draft = { ...emptyDraft(), nodes: [{ id: 'node_1', type: 't', config: {} }] }

    expect(nextNodeId(draft)).toBe('node_2')
    expect(nextNodeId(draft, 'cond')).toBe('cond_1')
    expect(isNodeId('node_2')).toBe(true)
    expect(isNodeId('trigger')).toBe(false)
    expect(isNodeId('Node')).toBe(false)
  })
})

describe('node ids', () => {
  const referring = (config: Draft['nodes'][number]['config']): Draft => ({
    ...emptyDraft(),
    nodes: [{ id: 'node_2', type: 't', config }],
  })

  it('does not reuse the id a removed step is still referred to by', () => {
    expect(nextNodeId(referring({ body: 'See {{ node_1.url }}' }))).toBe('node_3')
  })

  it('reads references in nested values and in templates still being typed', () => {
    const draft = referring({ list: ['{{node_1.a}}'], nested: { body: '{{ node_3.url' } })

    expect(nextNodeId(draft)).toBe('node_4')
  })
})

describe('graph', () => {
  const edges = [
    { from: 'trigger', to: 'a' },
    { from: 'a', to: 'b' },
    { from: 'b', to: 'c' },
    { from: 'c', to: 'b' },
  ]

  it('walks ancestors and descendants, nearest first', () => {
    expect(ancestorsOf(edges.slice(0, 3), 'c')).toEqual(['b', 'a', 'trigger'])
    expect(descendantsOf(edges.slice(0, 3), 'a')).toEqual(['b', 'c'])
  })

  it('finds the nodes on a cycle', () => {
    expect(isOnCycle(edges, 'b')).toBe(true)
    expect(isOnCycle(edges, 'a')).toBe(false)
  })
})
