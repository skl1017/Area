// What every part of the builder reads (the draft, the catalog, the issues,
// the selected step) and the edits they share, so the canvas, the list and
// the step editor stay views of one draft.

import type { CatalogEntry } from '@area/shared/api/catalog'
import type { Branch, CatalogNode, Connection, StepStatus, Webhook } from '@area/shared/api/types'
import type { CatalogIndex, Draft, IssueField } from '@area/shared/workflow'
import { createContext, type ReactNode, useContext } from 'react'
import type { IssueIndex } from '@/features/builder/issues'
import type { BuilderForm } from '@/features/builder/use-builder-form'
import type { CatalogLabel } from '@/hooks/use-catalog-labels'

// Where the step chosen in the picker goes: the trigger, or after a step
// (on `branch` when that step is the condition).
export type PickerTarget = { kind: 'trigger' } | { kind: 'step'; after: string; branch?: Branch }

export type BuilderContextValue = {
  form: BuilderForm
  draft: Draft
  catalog: CatalogIndex
  label: CatalogLabel
  // True while a save is in flight: the draft must not change.
  locked: boolean
  // Undefined while they load.
  connections: readonly Connection[] | undefined
  webhooks: readonly Webhook[] | undefined
  // The issues to show: the client's once a save was tried, the server's always.
  issues: IssueIndex
  // Every issue the client finds, for an input the user already filled in.
  clientIssues: IssueIndex
  // Hides the server's issues on a field the user just changed.
  dismissServerIssues: (nodeId: string, field: IssueField, inputKey?: string) => void
  // The step open in the editor panel.
  selectedId: string | null
  select: (nodeId: string | null) => void
  // Replaces the steps and links (graph or list edit).
  edit: (next: Draft) => void
  // Where the step being chosen in the panel will go, or null.
  pickerTarget: PickerTarget | null
  openPicker: (target: PickerTarget) => void
  closePicker: () => void
  // State of each step in the test run being followed.
  stepStatus: (nodeId: string) => StepStatus | undefined
  // Read by screen readers (polite).
  announce: (message: string) => void
  // Moves the focus to an element once React has rendered the edit.
  focusLater: (elementId: string) => void
}

const BuilderContext = createContext<BuilderContextValue | null>(null)

export function BuilderProvider({
  value,
  children,
}: {
  value: BuilderContextValue
  children: ReactNode
}) {
  return <BuilderContext value={value}>{children}</BuilderContext>
}

export function useBuilder(): BuilderContextValue {
  const value = useContext(BuilderContext)
  if (!value) throw new Error('useBuilder must be used inside BuilderProvider')
  return value
}

// The catalog entry of a step, or undefined when its type left the catalog.
export function useStepEntry(nodeId: string): CatalogEntry | undefined {
  const { draft, catalog } = useBuilder()
  const node = draft.nodes.find((n) => n.id === nodeId)
  return node ? catalog.get(node.type) : undefined
}

export type StepNames = {
  // The node's name in the catalog, or its type.
  name: string
  service: string
  // The service's id, for its colour tile; null for a type the catalog lacks.
  serviceId: string | null
  kind: CatalogNode['kind'] | null
}

// Names of a step for display.
export function useStepNames(): (nodeId: string) => StepNames {
  const { draft, catalog, label } = useBuilder()
  return (nodeId) => {
    const node = draft.nodes.find((n) => n.id === nodeId)
    const entry = node ? catalog.get(node.type) : undefined
    if (!node || !entry) {
      return { name: node?.type ?? nodeId, service: '', serviceId: null, kind: null }
    }
    return {
      name: label(entry.node.nameKey, entry.node.type),
      service: label(entry.service.nameKey, entry.service.id),
      serviceId: entry.service.id,
      kind: entry.node.kind,
    }
  }
}
