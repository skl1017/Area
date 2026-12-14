// The builder's model of a workflow: the trigger and the other nodes in one
// list, the trigger under the reserved id `trigger`. It converts to and from
// the contract (WorkflowInput / Workflow) without losing anything.
import type { CatalogEntry } from '../api/catalog'
import type {
  CatalogNode,
  Config,
  Edge,
  NodeInput,
  Position,
  TriggerInput,
  Workflow,
  WorkflowInput,
} from '../api/types'
import { TRIGGER_ID } from './graph'
import { referencedNodeIds } from './template'

export type DraftNode = {
  // `trigger` for the trigger, otherwise a NodeId (`^[a-z][a-z0-9_]{0,63}$`).
  id: string
  type: string
  connectionId?: string
  config: Config
  position?: Position
}

export type Draft = {
  name: string
  nodes: DraftNode[]
  edges: Edge[]
}

// Node definitions by `type` (see indexCatalog in api/catalog).
export type CatalogIndex = ReadonlyMap<string, CatalogEntry>

export function emptyDraft(name = ''): Draft {
  return { name, nodes: [], edges: [] }
}

export function fromWorkflow(workflow: Workflow): Draft {
  return {
    name: workflow.name,
    nodes: [{ id: TRIGGER_ID, ...workflow.trigger }, ...workflow.nodes],
    edges: workflow.edges.map((edge) => ({ ...edge })),
  }
}

function withoutUndefined(config: Config): Config {
  return Object.fromEntries(Object.entries(config).filter(([, value]) => value !== undefined))
}

function toTriggerInput(node: DraftNode): TriggerInput {
  const input: TriggerInput = { type: node.type, config: withoutUndefined(node.config) }
  if (node.connectionId) input.connectionId = node.connectionId
  if (node.position) input.position = node.position
  return input
}

function toNodeInput(node: DraftNode): NodeInput {
  return { id: node.id, ...toTriggerInput(node) }
}

export type ToWorkflowInput =
  { ok: true; input: WorkflowInput } | { ok: false; error: 'NO_TRIGGER' }

// The body of POST / PUT /api/v1/workflows. Nodes keep their order, so the
// `body.nodes[i]` of a 422 points at `draft.nodes` without the trigger.
export function toWorkflowInput(draft: Draft): ToWorkflowInput {
  const trigger = draft.nodes.find((node) => node.id === TRIGGER_ID)
  if (!trigger) return { ok: false, error: 'NO_TRIGGER' }
  return {
    ok: true,
    input: {
      name: draft.name,
      trigger: toTriggerInput(trigger),
      nodes: draft.nodes.filter((node) => node.id !== TRIGGER_ID).map(toNodeInput),
      edges: draft.edges.map((edge) => ({ ...edge })),
    },
  }
}

export function findNode(draft: Draft, nodeId: string): DraftNode | undefined {
  return draft.nodes.find((node) => node.id === nodeId)
}

export function catalogNodeOf(
  catalog: CatalogIndex,
  draft: Draft,
  nodeId: string,
): CatalogNode | undefined {
  const node = findNode(draft, nodeId)
  return node ? catalog.get(node.type)?.node : undefined
}

export function isCondition(catalog: CatalogIndex, draft: Draft, nodeId: string): boolean {
  return catalogNodeOf(catalog, draft, nodeId)?.kind === 'condition'
}

const NODE_ID = /^[a-z][a-z0-9_]{0,63}$/

export function isNodeId(value: string): boolean {
  return NODE_ID.test(value) && value !== TRIGGER_ID
}

function referencesIn(value: unknown): string[] {
  if (typeof value === 'string') return referencedNodeIds(value)
  if (typeof value !== 'object' || value === null) return []
  return Object.values(value).flatMap(referencesIn)
}

// A free id `<prefix>_<n>`, `n` counting from 1. An id a config still refers to
// is not free: the new step would capture the reference to a removed one.
export function nextNodeId(draft: Draft, prefix = 'node'): string {
  const taken = new Set([
    ...draft.nodes.map((node) => node.id),
    ...draft.nodes.flatMap((node) => referencesIn(node.config)),
  ])
  for (let n = 1; ; n++) {
    const id = `${prefix}_${n}`
    if (!taken.has(id)) return id
  }
}

// Adds a node, or the trigger when `node.id` is `trigger` (replacing the
// previous one, whose edges are kept).
export function addNode(draft: Draft, node: DraftNode): Draft {
  return { ...draft, nodes: [...draft.nodes.filter((n) => n.id !== node.id), node] }
}

export function updateNode(
  draft: Draft,
  nodeId: string,
  update: (node: DraftNode) => DraftNode,
): Draft {
  return {
    ...draft,
    nodes: draft.nodes.map((node) => (node.id === nodeId ? update(node) : node)),
  }
}

// Removes a node and every edge that touches it.
export function removeNode(draft: Draft, nodeId: string): Draft {
  return {
    ...draft,
    nodes: draft.nodes.filter((node) => node.id !== nodeId),
    edges: draft.edges.filter((edge) => edge.from !== nodeId && edge.to !== nodeId),
  }
}

export function removeEdge(draft: Draft, { from, to }: Pick<Edge, 'from' | 'to'>): Draft {
  return { ...draft, edges: draft.edges.filter((edge) => edge.from !== from || edge.to !== to) }
}
