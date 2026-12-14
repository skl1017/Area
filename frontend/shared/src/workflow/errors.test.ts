import { describe, expect, it } from 'vitest'
import type { WorkflowInput } from '../api/types'
import { issuesByNode, normalizeLocation, placeWorkflowErrors } from './errors'

const input: WorkflowInput = {
  name: 'w',
  trigger: { type: 'github.issue_opened', config: {} },
  nodes: [
    { id: 'cond_1', type: 'core.condition', config: {} },
    { id: 'node_2', type: 'github.comment_issue', config: {} },
  ],
  edges: [{ from: 'trigger', to: 'cond_1' }],
}

const error = (location: string, code: string, nodeId?: string) => ({
  location,
  code,
  message: `${code} at ${location}`,
  ...(nodeId ? { nodeId } : {}),
})

describe('placeWorkflowErrors', () => {
  it('places each 422 error on its node, field and input', () => {
    const placed = placeWorkflowErrors(
      [
        error('body.nodes[1].config.content', 'TEMPLATE_NOT_ANCESTOR', 'node_2'),
        error('body.nodes[0].config.operator', 'MISSING_INPUT'),
        error('body.trigger.config.repo', 'MISSING_INPUT'),
        error('body.trigger.type', 'NOT_A_TRIGGER'),
        error('body.nodes[1].connectionId', 'CONNECTION_REQUIRED', 'node_2'),
        error('body.nodes[0].id', 'UNREACHABLE_NODE', 'cond_1'),
        error('body.edges[0].branch', 'INVALID_BRANCH'),
        error('body.edges', 'CYCLE'),
        error('body.name', 'TOO_LONG'),
        error('query.limit', 'TOO_BIG'),
      ],
      input,
    )

    expect(
      placed.map(({ nodeId, field, inputKey, edgeIndex }) => [nodeId, field, inputKey, edgeIndex]),
    ).toEqual([
      ['node_2', 'config', 'content', null],
      ['cond_1', 'config', 'operator', null],
      ['trigger', 'config', 'repo', null],
      ['trigger', 'type', null, null],
      ['node_2', 'connectionId', null, null],
      ['cond_1', null, null, null],
      [null, 'edges', null, 0],
      [null, 'edges', null, null],
      [null, 'name', null, null],
      [null, null, null, null],
    ])
    expect(placed[0]).toMatchObject({
      code: 'TEMPLATE_NOT_ANCESTOR',
      location: 'body.nodes[1].config.content',
    })
  })

  it('groups issues by node', () => {
    const placed = placeWorkflowErrors(
      [error('body.trigger.type', 'NOT_A_TRIGGER'), error('body.name', 'TOO_LONG')],
      input,
    )

    const byNode = issuesByNode(placed)

    expect(byNode.get('trigger')?.map((e) => e.code)).toEqual(['NOT_A_TRIGGER'])
    expect(byNode.get(null)?.map((e) => e.code)).toEqual(['TOO_LONG'])
  })

  it('reads the JSON Pointer locations of a VALIDATION_FAILED', () => {
    expect(normalizeLocation('body/nodes/1/config/a~1b')).toBe('body.nodes[1].config.a/b')
    expect(normalizeLocation('body.name')).toBe('body.name')
    const placed = placeWorkflowErrors(
      [
        error('body/nodes/1/connectionId', 'VALIDATION_FAILED'),
        error('body/trigger/config', 'VALIDATION_FAILED'),
        error('body/edges/0/branch', 'VALIDATION_FAILED'),
      ],
      input,
    )
    expect(placed.map(({ nodeId, field, edgeIndex }) => [nodeId, field, edgeIndex])).toEqual([
      ['node_2', 'connectionId', null],
      ['trigger', 'config', null],
      [null, 'edges', 0],
    ])
    expect(placed[0]?.location).toBe('body/nodes/1/connectionId')
  })
})
