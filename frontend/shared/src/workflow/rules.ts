// The engine rules, checked in the builder before saving. The same codes as
// the 422 `WORKFLOW_INVALID` of workflow-service, so one translation serves
// both; the server stays the reference and checks everything again.
import type { Branch, Edge, Connection as UserConnection } from '../api/types'
import { configErrors } from './config'
import { connectionIssue } from './connections'
import { type CatalogIndex, type Draft, isCondition } from './draft'
import { ancestorsOf, descendantsOf, isOnCycle, TRIGGER_ID } from './graph'
import { templateScope } from './references'

export type IssueField = 'name' | 'id' | 'type' | 'connectionId' | 'config' | 'edges'

export type WorkflowIssue = {
  // A WORKFLOW_INVALID code (`MERGE`, `MISSING_INPUT`…) or a client one
  // (`NO_TRIGGER`, `NAME_REQUIRED`, `NAME_TOO_LONG`, `INVALID_NODE_ID`).
  code: string
  // The node concerned (`trigger` for the trigger), or null.
  nodeId: string | null
  field: IssueField | null
  // The config input concerned, when `field` is `config`.
  inputKey: string | null
  // The edge concerned, as an index of `draft.edges`.
  edgeIndex: number | null
}

const NAME_MAX = 80
const NODE_ID = /^[a-z][a-z0-9_]{0,63}$/
const BRANCHES: readonly Branch[] = ['true', 'false']

function issue(code: string, at: Partial<Omit<WorkflowIssue, 'code'>> = {}): WorkflowIssue {
  return { code, nodeId: null, field: null, inputKey: null, edgeIndex: null, ...at }
}

export type Rules = {
  catalog: CatalogIndex
  // The user's connections: when given, each connectionId is checked against
  // them (CONNECTION_NOT_FOUND, CONNECTION_WRONG_SERVICE, CONNECTION_MISSING_SCOPES).
  connections?: readonly UserConnection[]
}

// The branches still free on a condition.
export function freeBranches(draft: Draft, conditionId: string): Branch[] {
  const used = new Set(draft.edges.filter((e) => e.from === conditionId).map((e) => e.branch))
  return BRANCHES.filter((branch) => !used.has(branch))
}

// At most one condition per workflow.
export function canAddCondition(draft: Draft, { catalog }: Rules): boolean {
  return !draft.nodes.some((node) => isCondition(catalog, draft, node.id))
}

export type ConnectError =
  | 'UNKNOWN_EDGE_END'
  | 'CYCLE'
  | 'MERGE'
  | 'MULTIPLE_SUCCESSORS'
  | 'INVALID_BRANCH'
  | 'CONDITION_IN_BRANCH'

type Connection = Rules & { from: string; to: string; branch?: Branch }

// Why an edge `from → to` would break a rule, or null when it may be drawn.
export function connectError(
  draft: Draft,
  { catalog, from, to, branch }: Connection,
): ConnectError | null {
  const ids = new Set(draft.nodes.map((node) => node.id))
  if (!ids.has(from) || !ids.has(to) || to === TRIGGER_ID) return 'UNKNOWN_EDGE_END'
  if (from === to || descendantsOf(draft.edges, to).includes(from)) return 'CYCLE'
  if (draft.edges.some((edge) => edge.to === to)) return 'MERGE'
  const fromCondition = isCondition(catalog, draft, from)
  if (fromCondition) {
    const free = freeBranches(draft, from)
    if (branch ? !free.includes(branch) : free.length === 0) return 'INVALID_BRANCH'
  } else if (draft.edges.some((edge) => edge.from === from)) {
    return 'MULTIPLE_SUCCESSORS'
  }
  const above = [from, ...ancestorsOf(draft.edges, from)]
  const below = [to, ...descendantsOf(draft.edges, to)]
  const conditionAbove = above.some((id) => isCondition(catalog, draft, id))
  const conditionBelow = below.some((id) => isCondition(catalog, draft, id))
  return conditionAbove && conditionBelow ? 'CONDITION_IN_BRANCH' : null
}

export type Connect = { ok: true; draft: Draft } | { ok: false; error: ConnectError }

// Draws `from → to`. An edge leaving a condition takes `branch`, or the first
// free one.
export function connect(draft: Draft, connection: Connection): Connect {
  const error = connectError(draft, connection)
  if (error) return { ok: false, error }
  const edge: Edge = { from: connection.from, to: connection.to }
  if (isCondition(connection.catalog, draft, connection.from)) {
    const branch = connection.branch ?? freeBranches(draft, connection.from)[0]
    if (branch) edge.branch = branch
  }
  return { ok: true, draft: { ...draft, edges: [...draft.edges, edge] } }
}

function nameIssues(draft: Draft): WorkflowIssue[] {
  if (draft.name.trim() === '') return [issue('NAME_REQUIRED', { field: 'name' })]
  if (draft.name.length > NAME_MAX) return [issue('NAME_TOO_LONG', { field: 'name' })]
  return []
}

function nodeIssues(draft: Draft, { catalog, connections }: Rules): WorkflowIssue[] {
  const issues: WorkflowIssue[] = []
  if (!draft.nodes.some((node) => node.id === TRIGGER_ID)) issues.push(issue('NO_TRIGGER'))
  const seen = new Set<string>()
  for (const node of draft.nodes) {
    const at = { nodeId: node.id }
    if (seen.has(node.id)) issues.push(issue('DUPLICATE_NODE_ID', { ...at, field: 'id' }))
    seen.add(node.id)
    if (node.id !== TRIGGER_ID && !NODE_ID.test(node.id)) {
      issues.push(issue('INVALID_NODE_ID', { ...at, field: 'id' }))
    }
    const definition = catalog.get(node.type)?.node
    if (!definition) {
      issues.push(issue('UNKNOWN_NODE_TYPE', { ...at, field: 'type' }))
      continue
    }
    if (node.id === TRIGGER_ID && definition.kind !== 'trigger') {
      issues.push(issue('NOT_A_TRIGGER', { ...at, field: 'type' }))
    } else if (node.id !== TRIGGER_ID && definition.kind === 'trigger') {
      issues.push(issue('TRIGGER_IN_NODES', { ...at, field: 'type' }))
    }
    if (definition.requires && !node.connectionId) {
      issues.push(issue('CONNECTION_REQUIRED', { ...at, field: 'connectionId' }))
    }
    const connectionCode =
      connections && connectionIssue(definition, node.connectionId, connections)
    if (connectionCode) issues.push(issue(connectionCode, { ...at, field: 'connectionId' }))
    const scope = templateScope(draft, { catalog, nodeId: node.id })
    for (const error of configErrors(definition, node.config, scope)) {
      issues.push(issue(error.code, { ...at, field: 'config', inputKey: error.key }))
    }
  }
  return issues
}

function edgeIssues(draft: Draft, { catalog }: Rules): WorkflowIssue[] {
  const issues: WorkflowIssue[] = []
  const ids = new Set(draft.nodes.map((node) => node.id))
  const branchesSeen = new Set<string>()
  draft.edges.forEach((edge, edgeIndex) => {
    const at = { field: 'edges' as const, edgeIndex }
    if (!ids.has(edge.from) || !ids.has(edge.to) || edge.to === TRIGGER_ID) {
      issues.push(issue('UNKNOWN_EDGE_END', at))
    }
    const fromCondition = isCondition(catalog, draft, edge.from)
    if (fromCondition !== (edge.branch !== undefined)) {
      issues.push(issue('INVALID_BRANCH', { ...at, nodeId: fromCondition ? edge.from : null }))
    } else if (edge.branch) {
      const key = `${edge.from}\u0000${edge.branch}`
      if (branchesSeen.has(key)) issues.push(issue('INVALID_BRANCH', { ...at, nodeId: edge.from }))
      branchesSeen.add(key)
    }
  })
  return issues
}

function graphIssues(draft: Draft, { catalog }: Rules): WorkflowIssue[] {
  const issues: WorkflowIssue[] = []
  const reachable = new Set(descendantsOf(draft.edges, TRIGGER_ID))
  const conditions = draft.nodes.filter((node) => isCondition(catalog, draft, node.id))
  for (const node of draft.nodes) {
    const at = { nodeId: node.id }
    if (node.id !== TRIGGER_ID && !reachable.has(node.id)) {
      issues.push(issue('UNREACHABLE_NODE', at))
    }
    if (isOnCycle(draft.edges, node.id)) issues.push(issue('CYCLE', at))
    if (draft.edges.filter((edge) => edge.to === node.id).length > 1) {
      issues.push(issue('MERGE', at))
    }
    const successors = draft.edges.filter((edge) => edge.from === node.id).length
    if (successors > 1 && !isCondition(catalog, draft, node.id)) {
      issues.push(issue('MULTIPLE_SUCCESSORS', at))
    }
  }
  for (const condition of conditions.slice(1)) {
    issues.push(issue('TOO_MANY_CONDITIONS', { nodeId: condition.id }))
  }
  for (const condition of conditions) {
    const below = new Set(descendantsOf(draft.edges, condition.id))
    for (const other of conditions) {
      if (other.id !== condition.id && below.has(other.id)) {
        issues.push(issue('CONDITION_IN_BRANCH', { nodeId: other.id }))
      }
    }
  }
  return issues
}

// Every issue of a draft. An empty list means the server should accept it,
// connection scopes and ownership aside.
export function validateDraft(draft: Draft, rules: Rules): WorkflowIssue[] {
  return [
    ...nameIssues(draft),
    ...nodeIssues(draft, rules),
    ...edgeIssues(draft, rules),
    ...graphIssues(draft, rules),
  ]
}
