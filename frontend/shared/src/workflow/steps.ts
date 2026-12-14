// A workflow read as an ordered list of steps (the trigger, the steps after
// it, the two branches of the condition), and the edits a list makes: insert
// after a step, remove, move up or down, attach a loose step. Lists render
// this instead of a graph, so every edit stays possible without a pointer.
import type { Branch, Edge } from '../api/types'
import { type Draft, type DraftNode, isCondition, removeNode } from './draft'
import { predecessorsOf, TRIGGER_ID } from './graph'
import { canAddCondition, connectError, freeBranches, type Rules } from './rules'

const BRANCHES: readonly Branch[] = ['true', 'false']

type Catalog = Pick<Rules, 'catalog'>

export type OutlineBranch = { branch: Branch; steps: OutlineStep[] }

// `branches` on a condition only: always `true` then `false`, empty when free.
export type OutlineStep = { id: string; branches?: OutlineBranch[] }

export type Outline = {
  // From the trigger; empty without one.
  main: OutlineStep[]
  // Chains nothing valid leads to: unreachable steps, a second successor of a
  // step that is not a condition. Each node appears once in the outline.
  loose: OutlineStep[][]
}

function edge(from: string, to: string, branch: Branch | undefined): Edge {
  return branch ? { from, to, branch } : { from, to }
}

export function outline(draft: Draft, { catalog }: Catalog): Outline {
  const ids = new Set(draft.nodes.map((node) => node.id))
  const visited = new Set<string>()
  const pending: string[] = []

  function chain(start: string): OutlineStep[] {
    const steps: OutlineStep[] = []
    let current: string | undefined = start
    while (current !== undefined && ids.has(current) && !visited.has(current)) {
      const id: string = current
      visited.add(id)
      const out = draft.edges.filter((e) => e.from === id && ids.has(e.to))
      if (isCondition(catalog, draft, id)) {
        const taken = new Set<Edge>()
        const branches = BRANCHES.map((branch) => {
          const head = out.find((e) => e.branch === branch)
          if (head) taken.add(head)
          return { branch, steps: head ? chain(head.to) : [] }
        })
        pending.push(...out.filter((e) => !taken.has(e)).map((e) => e.to))
        steps.push({ id, branches })
        return steps
      }
      steps.push({ id })
      const [next, ...extra] = out
      pending.push(...extra.map((e) => e.to))
      current = next?.to
    }
    return steps
  }

  const loose: OutlineStep[][] = []
  function addLoose(id: string): void {
    if (!visited.has(id)) loose.push(chain(id))
    for (let next = pending.shift(); next !== undefined; next = pending.shift()) {
      if (!visited.has(next)) loose.push(chain(next))
    }
  }

  const main = ids.has(TRIGGER_ID) ? chain(TRIGGER_ID) : []
  for (let next = pending.shift(); next !== undefined; next = pending.shift()) addLoose(next)
  const roots = draft.nodes.filter(
    (node) => predecessorsOf(draft.edges, node.id).filter((id) => ids.has(id)).length === 0,
  )
  for (const node of roots) addLoose(node.id)
  // Whatever is left sits on a cycle with no way in.
  for (const node of draft.nodes) addLoose(node.id)
  return { main, loose }
}

export type InsertError = 'UNKNOWN_EDGE_END' | 'TOO_MANY_CONDITIONS' | 'DUPLICATE_NODE_ID'

export type Insert = { ok: true; draft: Draft } | { ok: false; error: InsertError }

type Placement = Catalog & {
  node: DraftNode
  after: string
  // When `after` is a condition: the branch to insert on, `true` by default.
  branch?: Branch
}

// Puts `node` right after `after`. The step that followed now follows the new
// one, on its `true` branch when the new step is a condition.
export function insertStep(draft: Draft, { catalog, node, after, branch }: Placement): Insert {
  if (!draft.nodes.some((n) => n.id === after)) return { ok: false, error: 'UNKNOWN_EDGE_END' }
  if (draft.nodes.some((n) => n.id === node.id)) return { ok: false, error: 'DUPLICATE_NODE_ID' }
  // With no other condition, the new one cannot sit in a branch.
  const newIsCondition = catalog.get(node.type)?.node.kind === 'condition'
  if (newIsCondition && !canAddCondition(draft, { catalog })) {
    return { ok: false, error: 'TOO_MANY_CONDITIONS' }
  }
  const onBranch = isCondition(catalog, draft, after) ? (branch ?? 'true') : undefined
  const outgoing = draft.edges.find(
    (e) => e.from === after && (onBranch === undefined || e.branch === onBranch),
  )
  const edges = draft.edges.filter((e) => e !== outgoing)
  edges.push(edge(after, node.id, onBranch))
  if (outgoing) edges.push(edge(node.id, outgoing.to, newIsCondition ? 'true' : undefined))
  return { ok: true, draft: { ...draft, nodes: [...draft.nodes, node], edges } }
}

// Removes a step and links the step before it to the one after it. For a
// condition, that is the first step of its `true` branch (else `false`): the
// other branch is left loose, to attach or remove.
export function removeStep(draft: Draft, { catalog, nodeId }: Catalog & { nodeId: string }): Draft {
  const incoming = draft.edges.find((e) => e.to === nodeId)
  const out = draft.edges.filter((e) => e.from === nodeId)
  const next = isCondition(catalog, draft, nodeId)
    ? (out.find((e) => e.branch === 'true') ?? out.find((e) => e.branch === 'false'))
    : out[0]
  const removed = removeNode(draft, nodeId)
  if (!incoming || !next || incoming.from === next.to) return removed
  return { ...removed, edges: [...removed.edges, edge(incoming.from, next.to, incoming.branch)] }
}

export type MoveDirection = 'up' | 'down'

type Move = Catalog & { nodeId: string; direction: MoveDirection }

// Swaps a step with the one before it (`up`) or after it (`down`) in its
// chain, or returns null when it cannot move: the trigger and the condition
// stay in place, and no step crosses them.
export function moveStep(draft: Draft, { catalog, nodeId, direction }: Move): Draft | null {
  if (direction === 'down') {
    const out = draft.edges.filter((e) => e.from === nodeId)
    const next = out[0]
    if (out.length !== 1 || !next) return null
    return moveStep(draft, { catalog, nodeId: next.to, direction: 'up' })
  }
  if (nodeId === TRIGGER_ID || isCondition(catalog, draft, nodeId)) return null
  const toNode = draft.edges.filter((e) => e.to === nodeId)
  const fromPrevious = toNode[0]
  if (toNode.length !== 1 || !fromPrevious) return null
  const previous = fromPrevious.from
  if (previous === TRIGGER_ID || isCondition(catalog, draft, previous)) return null
  if (draft.edges.filter((e) => e.from === previous).length !== 1) return null
  const toPrevious = draft.edges.filter((e) => e.to === previous)
  const intoPrevious = toPrevious[0]
  if (toPrevious.length !== 1 || !intoPrevious) return null
  const out = draft.edges.filter((e) => e.from === nodeId)
  if (out.length > 1) return null
  const after = out[0]
  const replaced = new Set<Edge>([intoPrevious, fromPrevious, ...out])
  const edges = draft.edges.filter((e) => !replaced.has(e))
  edges.push(
    edge(intoPrevious.from, nodeId, intoPrevious.branch),
    edge(nodeId, previous, undefined),
  )
  if (after) edges.push(edge(previous, after.to, undefined))
  return { ...draft, edges }
}

export type Attachment = { from: string; branch?: Branch }

// Where a step that nothing leads to may be attached: after any step whose
// next slot is free (each free branch of a condition) without breaking a rule.
export function attachTargets(
  draft: Draft,
  { catalog, nodeId }: Catalog & { nodeId: string },
): Attachment[] {
  return draft.nodes.flatMap((node) => {
    const slots: Attachment[] = isCondition(catalog, draft, node.id)
      ? freeBranches(draft, node.id).map((branch) => ({ from: node.id, branch }))
      : [{ from: node.id }]
    return slots.filter((slot) => connectError(draft, { catalog, ...slot, to: nodeId }) === null)
  })
}
