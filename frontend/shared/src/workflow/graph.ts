// Walks over the edges of a workflow. Defined on any graph, valid or not.
import type { Edge } from '../api/types'

// The id of the trigger, reserved: no other node may use it.
export const TRIGGER_ID = 'trigger'

export function predecessorsOf(edges: readonly Edge[], nodeId: string): string[] {
  return edges.filter((edge) => edge.to === nodeId).map((edge) => edge.from)
}

export function successorsOf(edges: readonly Edge[], nodeId: string): string[] {
  return edges.filter((edge) => edge.from === nodeId).map((edge) => edge.to)
}

function walk(start: string, next: (nodeId: string) => string[]): string[] {
  const seen = new Set<string>()
  const queue = [start]
  for (let current = queue.shift(); current !== undefined; current = queue.shift()) {
    for (const id of next(current)) {
      if (seen.has(id)) continue
      seen.add(id)
      queue.push(id)
    }
  }
  seen.delete(start)
  return [...seen]
}

// The nodes from which `nodeId` is reachable, nearest first: the only nodes
// its templates may reference.
export function ancestorsOf(edges: readonly Edge[], nodeId: string): string[] {
  return walk(nodeId, (id) => predecessorsOf(edges, id))
}

// The nodes reachable from `nodeId`, nearest first.
export function descendantsOf(edges: readonly Edge[], nodeId: string): string[] {
  return walk(nodeId, (id) => successorsOf(edges, id))
}

// Whether `nodeId` can reach itself.
export function isOnCycle(edges: readonly Edge[], nodeId: string): boolean {
  return successorsOf(edges, nodeId).some(
    (next) => next === nodeId || descendantsOf(edges, next).includes(nodeId),
  )
}
