import { describe, expect, it } from 'vitest'
import { index as catalog } from '../test/fixtures'
import type { Draft, DraftNode } from './draft'
import { validateDraft } from './rules'
import { attachTargets, insertStep, moveStep, outline, removeStep } from './steps'

const CONNECTION = '0193a6c4-6f2e-7c3a-9d41-2b7f0e1a5c10'

const trigger: DraftNode = {
  id: 'trigger',
  type: 'github.issue_opened',
  connectionId: CONNECTION,
  config: { repo: 'acme/api' },
}
const condition = (id = 'cond_1'): DraftNode => ({
  id,
  type: 'core.condition',
  config: { operator: 'eq' },
})
const comment = (id: string): DraftNode => ({
  id,
  type: 'github.comment_issue',
  connectionId: CONNECTION,
  config: { repo: 'acme/api', issueNumber: '1', body: id },
})

const draft = (nodes: DraftNode[], edges: Draft['edges']): Draft => ({ name: 'w', nodes, edges })

// trigger → a → cond_1 ─true→ b → c ; ─false→ d
const tree = draft(
  [trigger, comment('a'), condition(), comment('b'), comment('c'), comment('d')],
  [
    { from: 'trigger', to: 'a' },
    { from: 'a', to: 'cond_1' },
    { from: 'cond_1', to: 'b', branch: 'true' },
    { from: 'b', to: 'c' },
    { from: 'cond_1', to: 'd', branch: 'false' },
  ],
)

const ids = (steps: { id: string }[]) => steps.map((step) => step.id)

function inserted(from: Draft, placement: Omit<Parameters<typeof insertStep>[1], 'catalog'>) {
  const result = insertStep(from, { catalog, ...placement })
  if (!result.ok) throw new Error(result.error)
  return result.draft
}

describe('outline', () => {
  it('reads the trigger chain, then both branches of the condition', () => {
    const { main, loose } = outline(tree, { catalog })
    expect(ids(main)).toEqual(['trigger', 'a', 'cond_1'])
    const branches = main[2]?.branches ?? []
    expect(branches.map((b) => [b.branch, ids(b.steps)])).toEqual([
      ['true', ['b', 'c']],
      ['false', ['d']],
    ])
    expect(loose).toEqual([])
  })

  it('gives an empty branch for a free one and lists loose steps once', () => {
    const partial = draft(
      [trigger, condition(), comment('b'), comment('x'), comment('y'), comment('z')],
      [
        { from: 'trigger', to: 'cond_1' },
        { from: 'cond_1', to: 'b', branch: 'true' },
        { from: 'x', to: 'y' },
        { from: 'trigger', to: 'z' },
      ],
    )
    const { main, loose } = outline(partial, { catalog })
    expect(main[1]?.branches?.map((b) => ids(b.steps))).toEqual([['b'], []])
    expect(loose.map(ids)).toEqual([['z'], ['x', 'y']])
  })

  it('still lists the steps of a cycle nothing leads to', () => {
    const cyclic = draft(
      [trigger, comment('a'), comment('b')],
      [
        { from: 'a', to: 'b' },
        { from: 'b', to: 'a' },
      ],
    )
    expect(outline(cyclic, { catalog }).loose.map(ids)).toEqual([['a', 'b']])
  })
})

describe('insertStep', () => {
  it('inserts between a step and the one that followed it', () => {
    const next = inserted(tree, { node: comment('n'), after: 'trigger' })
    expect(ids(outline(next, { catalog }).main)).toEqual(['trigger', 'n', 'a', 'cond_1'])
    expect(validateDraft(next, { catalog })).toEqual([])
  })

  it('inserts at the head of a branch', () => {
    const next = inserted(tree, { node: comment('n'), after: 'cond_1', branch: 'false' })
    const branches = outline(next, { catalog }).main[2]?.branches ?? []
    expect(branches.map((b) => ids(b.steps))).toEqual([
      ['b', 'c'],
      ['n', 'd'],
    ])
    expect(validateDraft(next, { catalog })).toEqual([])
  })

  it('puts what followed a new condition on its true branch', () => {
    const linear = draft([trigger, comment('a')], [{ from: 'trigger', to: 'a' }])
    const next = inserted(linear, { node: condition(), after: 'trigger' })
    expect(next.edges).toContainEqual({ from: 'cond_1', to: 'a', branch: 'true' })
    expect(validateDraft(next, { catalog })).toEqual([])
  })

  it('refuses a second condition, an unknown step and a taken id', () => {
    expect(insertStep(tree, { catalog, node: condition('cond_2'), after: 'c' })).toEqual({
      ok: false,
      error: 'TOO_MANY_CONDITIONS',
    })
    expect(insertStep(tree, { catalog, node: comment('n'), after: 'nope' })).toEqual({
      ok: false,
      error: 'UNKNOWN_EDGE_END',
    })
    expect(insertStep(tree, { catalog, node: comment('b'), after: 'trigger' })).toEqual({
      ok: false,
      error: 'DUPLICATE_NODE_ID',
    })
  })

  it('keeps four reactions or more in a valid chain', () => {
    let next = draft([trigger], [])
    for (const id of ['n1', 'n2', 'n3', 'n4', 'n5']) {
      const last = ids(outline(next, { catalog }).main).at(-1) ?? 'trigger'
      next = inserted(next, { node: comment(id), after: last })
    }
    expect(ids(outline(next, { catalog }).main)).toEqual(['trigger', 'n1', 'n2', 'n3', 'n4', 'n5'])
    expect(validateDraft(next, { catalog })).toEqual([])
  })
})

describe('removeStep', () => {
  it('links the steps around the removed one', () => {
    const next = removeStep(tree, { catalog, nodeId: 'b' })
    expect(next.edges).toContainEqual({ from: 'cond_1', to: 'c', branch: 'true' })
    expect(validateDraft(next, { catalog })).toEqual([])
  })

  it('keeps the true branch of a removed condition and leaves the false one loose', () => {
    const next = removeStep(tree, { catalog, nodeId: 'cond_1' })
    const { main, loose } = outline(next, { catalog })
    expect(ids(main)).toEqual(['trigger', 'a', 'b', 'c'])
    expect(loose.map(ids)).toEqual([['d']])
  })
})

describe('moveStep', () => {
  const chain = draft(
    [trigger, comment('a'), comment('b'), comment('c')],
    [
      { from: 'trigger', to: 'a' },
      { from: 'a', to: 'b' },
      { from: 'b', to: 'c' },
    ],
  )

  it('swaps a step with its neighbour', () => {
    const up = moveStep(chain, { catalog, nodeId: 'c', direction: 'up' })
    const down = moveStep(chain, { catalog, nodeId: 'a', direction: 'down' })
    expect(up && ids(outline(up, { catalog }).main)).toEqual(['trigger', 'a', 'c', 'b'])
    expect(down && ids(outline(down, { catalog }).main)).toEqual(['trigger', 'b', 'a', 'c'])
    expect(up && validateDraft(up, { catalog })).toEqual([])
  })

  it('keeps the branch of the first step of a branch', () => {
    const next = moveStep(tree, { catalog, nodeId: 'c', direction: 'up' })
    expect(next?.edges).toContainEqual({ from: 'cond_1', to: 'c', branch: 'true' })
    expect(next && validateDraft(next, { catalog })).toEqual([])
  })

  it('never moves past the trigger or the condition', () => {
    expect(moveStep(chain, { catalog, nodeId: 'a', direction: 'up' })).toBeNull()
    expect(moveStep(chain, { catalog, nodeId: 'c', direction: 'down' })).toBeNull()
    expect(moveStep(tree, { catalog, nodeId: 'b', direction: 'up' })).toBeNull()
    expect(moveStep(tree, { catalog, nodeId: 'a', direction: 'down' })).toBeNull()
    expect(moveStep(tree, { catalog, nodeId: 'cond_1', direction: 'up' })).toBeNull()
  })
})

describe('attachTargets', () => {
  it('lists the free slots a loose step may follow', () => {
    const loose = draft(
      [trigger, condition(), comment('b'), comment('x')],
      [
        { from: 'trigger', to: 'cond_1' },
        { from: 'cond_1', to: 'b', branch: 'true' },
      ],
    )
    expect(attachTargets(loose, { catalog, nodeId: 'x' })).toEqual([
      { from: 'cond_1', branch: 'false' },
      { from: 'b' },
    ])
  })
})
