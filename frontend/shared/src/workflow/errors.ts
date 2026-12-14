// Places the errors of a 422 (VALIDATION_FAILED or WORKFLOW_INVALID) on the
// node and the field they concern, from their `location` and `nodeId`.
import type { ProblemError } from '../api/problem'
import type { WorkflowInput } from '../api/types'
import { TRIGGER_ID } from './graph'
import type { IssueField, WorkflowIssue } from './rules'

export type PlacedError = WorkflowIssue & {
  // English, for logs: translate `code` for the user.
  message: string
  location: string
}

// body.trigger…, body.nodes[i]…, body.edges[i]…, body.edges, body.name
const LOCATION = /^body\.(?:(trigger)|nodes\[(\d+)\]|(edges)(?:\[(\d+)\])?|(name))(?:\.(.+))?$/

function unescapePointer(segment: string): string {
  return segment.replaceAll('~1', '/').replaceAll('~0', '~')
}

// The schema check (VALIDATION_FAILED) writes a JSON Pointer after `body`
// (`body/nodes/0/config`); the catalog check writes `body.nodes[0].config`.
// Both are read in the second form.
export function normalizeLocation(location: string): string {
  if (!location.startsWith('body/')) return location
  return location
    .slice('body/'.length)
    .split('/')
    .map(unescapePointer)
    .reduce(
      (path, segment) => (/^\d+$/.test(segment) ? `${path}[${segment}]` : `${path}.${segment}`),
      'body',
    )
}

const NODE_FIELDS: readonly IssueField[] = ['id', 'type', 'connectionId', 'config']

function nodeField(rest: string | undefined): Pick<WorkflowIssue, 'field' | 'inputKey'> {
  if (!rest) return { field: null, inputKey: null }
  const [head, key] = rest.split('.')
  const field = NODE_FIELDS.find((name) => name === head) ?? null
  if (field === 'id') return { field: null, inputKey: null }
  return { field, inputKey: field === 'config' ? (key ?? null) : null }
}

// `input` is the body that was sent: `body.nodes[i]` is read in it when the
// error carries no `nodeId`. The trigger's errors never carry one.
export function placeWorkflowErrors(
  errors: readonly ProblemError[],
  input: WorkflowInput,
): PlacedError[] {
  return errors.map((error) => {
    const placed: PlacedError = {
      code: error.code,
      message: error.message,
      location: error.location,
      nodeId: error.nodeId ?? null,
      field: null,
      inputKey: null,
      edgeIndex: null,
    }
    const match = LOCATION.exec(normalizeLocation(error.location))
    if (!match) return placed
    const [, trigger, nodeIndex, edges, edgeIndex, name, rest] = match
    if (trigger) return { ...placed, nodeId: TRIGGER_ID, ...nodeField(rest) }
    if (nodeIndex !== undefined) {
      const nodeId = placed.nodeId ?? input.nodes[Number(nodeIndex)]?.id ?? null
      return { ...placed, nodeId, ...nodeField(rest) }
    }
    if (edges) {
      return {
        ...placed,
        field: 'edges',
        edgeIndex: edgeIndex === undefined ? null : Number(edgeIndex),
      }
    }
    if (name) return { ...placed, field: 'name' }
    return placed
  })
}

// Issues by node id; those on no node (name, edges) under `null`.
export function issuesByNode<Issue extends WorkflowIssue>(
  issues: readonly Issue[],
): Map<string | null, Issue[]> {
  const byNode = new Map<string | null, Issue[]>()
  for (const issue of issues) {
    const list = byNode.get(issue.nodeId) ?? []
    list.push(issue)
    byNode.set(issue.nodeId, list)
  }
  return byNode
}
