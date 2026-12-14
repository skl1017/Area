// Where each step sits on the canvas when it has no saved `position`: the
// steps after the trigger in a column, the two branches of the condition side
// by side below it, loose chains in columns on the right. No React Flow import,
// so the list mode can save positions without loading the canvas.
import type { Position } from '@area/shared/api/types'
import {
  type CatalogIndex,
  type Draft,
  type OutlineStep,
  outline,
  updateNode,
} from '@area/shared/workflow'

const COLUMN = 280
const ROW = 140

type Positions = Map<string, Position>

function place(steps: readonly OutlineStep[], at: Position, positions: Positions): number {
  let row = at.y
  for (const step of steps) {
    positions.set(step.id, { x: at.x, y: row })
    row += ROW
    if (!step.branches) continue
    const spread = COLUMN / 2
    const bottoms = step.branches.map((branch, index) =>
      place(branch.steps, { x: at.x + (index === 0 ? -spread : spread), y: row }, positions),
    )
    row = Math.max(row, ...bottoms)
  }
  return row
}

export function autoLayout(draft: Draft, catalog: CatalogIndex): Positions {
  const positions: Positions = new Map()
  const { main, loose } = outline(draft, { catalog })
  place(main, { x: 0, y: 0 }, positions)
  loose.forEach((chain, index) => {
    place(chain, { x: (index + 2) * COLUMN, y: 0 }, positions)
  })
  return positions
}

// The saved position of every step, or its automatic one.
export function displayedPositions(draft: Draft, catalog: CatalogIndex): Positions {
  const automatic = autoLayout(draft, catalog)
  const positions: Positions = new Map()
  for (const node of draft.nodes) {
    positions.set(node.id, node.position ?? automatic.get(node.id) ?? { x: 0, y: 0 })
  }
  return positions
}

// Gives every step the position it is shown at, so the canvas looks the same
// once the workflow is opened again.
export function withPositions(draft: Draft, catalog: CatalogIndex): Draft {
  const positions = displayedPositions(draft, catalog)
  return draft.nodes.reduce(
    (next, node) =>
      node.position
        ? next
        : updateNode(next, node.id, (n) => ({ ...n, position: positions.get(n.id) })),
    draft,
  )
}

// Forgets every saved position: the canvas lays the steps out again.
export function withoutPositions(draft: Draft): Draft {
  return {
    ...draft,
    nodes: draft.nodes.map(({ position: _position, ...node }) => node),
  }
}
