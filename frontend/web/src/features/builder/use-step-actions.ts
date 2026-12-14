import type { CatalogNode } from '@area/shared/api/types'
import { workflowErrorKey } from '@area/shared/i18n'
import {
  type Attachment,
  addNode,
  connect,
  connectionsFor,
  insertStep,
  type MoveDirection,
  missingScopes,
  moveStep,
  nextNodeId,
  removeStep,
  TRIGGER_ID,
} from '@area/shared/workflow'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { type PickerTarget, useBuilder, useStepNames } from '@/features/builder/builder-context'
import { EDITOR_HEADING_ID, STEPS_HEADING_ID, stepControlId } from '@/features/builder/dom-ids'
import { makeRoom } from '@/features/builder/layout'

// The edits on steps shared by the list and the canvas. Each one is announced
// to screen readers and leaves the focus somewhere useful.
export function useStepActions() {
  const { t } = useTranslation()
  const { draft, catalog, label, connections, edit, select, selectedId, announce, focusLater } =
    useBuilder()
  const names = useStepNames()

  // A connection of the right service that grants every scope, if any.
  function defaultConnection(node: CatalogNode): string | undefined {
    return connectionsFor(node, connections ?? []).find(
      (connection) =>
        connection.status === 'active' && missingScopes(node, connection).length === 0,
    )?.id
  }

  function add(target: PickerTarget, type: string): void {
    const entry = catalog.get(type)
    if (!entry) return
    const connectionId = defaultConnection(entry.node)
    if (target.kind === 'trigger') {
      const previous = draft.nodes.find((node) => node.id === TRIGGER_ID)
      edit(
        addNode(draft, {
          id: TRIGGER_ID,
          type,
          config: {},
          ...(connectionId ? { connectionId } : {}),
          ...(previous?.position ? { position: previous.position } : {}),
        }),
      )
      select(TRIGGER_ID)
    } else {
      const id = nextNodeId(draft, entry.node.kind === 'condition' ? 'cond' : 'node')
      const result = insertStep(draft, {
        catalog,
        node: { id, type, config: {}, ...(connectionId ? { connectionId } : {}) },
        after: target.after,
        ...(target.branch ? { branch: target.branch } : {}),
      })
      if (!result.ok) {
        toast.error(t(workflowErrorKey(result.error)))
        return
      }
      edit(makeRoom(result.draft, id))
      select(id)
    }
    announce(t('builder.announce.added', { name: label(entry.node.nameKey, entry.node.type) }))
    focusLater(EDITOR_HEADING_ID)
  }

  function remove(nodeId: string): void {
    const { name } = names(nodeId)
    edit(removeStep(draft, { catalog, nodeId }))
    if (selectedId === nodeId) select(null)
    announce(t('builder.announce.removed', { name }))
    focusLater(STEPS_HEADING_ID)
  }

  function canMove(nodeId: string, direction: MoveDirection): boolean {
    return moveStep(draft, { catalog, nodeId, direction }) !== null
  }

  function move(nodeId: string, direction: MoveDirection): void {
    const next = moveStep(draft, { catalog, nodeId, direction })
    if (!next) return
    edit(next)
    announce(
      t(direction === 'up' ? 'builder.announce.movedUp' : 'builder.announce.movedDown', {
        name: names(nodeId).name,
      }),
    )
    // Stays on the button while the step can keep moving that way.
    const again = moveStep(next, { catalog, nodeId, direction }) !== null
    focusLater(stepControlId(nodeId, again ? direction : 'edit'))
  }

  function attach(nodeId: string, target: Attachment): void {
    const result = connect(draft, { catalog, from: target.from, to: nodeId, branch: target.branch })
    if (!result.ok) {
      toast.error(t(workflowErrorKey(result.error)))
      return
    }
    edit(result.draft)
    announce(t('builder.announce.attached', { name: names(nodeId).name }))
    focusLater(stepControlId(nodeId, 'edit'))
  }

  return { add, remove, canMove, move, attach }
}
