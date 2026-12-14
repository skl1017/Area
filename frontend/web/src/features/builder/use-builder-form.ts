// The builder is one TanStack Form whose values are the draft workflow: the
// name, the steps and the links. Inputs bind to `nodes[i].config.<key>`; the
// graph and the list edit `nodes` and `edges` through `applyDraft`.
import type { Draft } from '@area/shared/workflow'
import { useForm, useStore } from '@tanstack/react-form'

type BuilderFormOptions = {
  // The saved draft (or an empty one): the reference for unsaved changes.
  defaults: Draft
  // Whether the draft may be sent: false keeps it here and calls onInvalid.
  canSave: (draft: Draft) => boolean
  onSave: (draft: Draft) => void
  onInvalid: () => void
}

export function useBuilderForm({ defaults, canSave, onSave, onInvalid }: BuilderFormOptions) {
  return useForm({
    defaultValues: defaults,
    validators: {
      onSubmit: ({ value }) => (canSave(value) ? undefined : 'WORKFLOW_INVALID'),
    },
    onSubmit: ({ value }) => onSave(value),
    onSubmitInvalid: () => onInvalid(),
  })
}

export type BuilderForm = ReturnType<typeof useBuilderForm>

// Replaces the steps and links in one edit.
export function applyDraft(form: BuilderForm, next: Draft): void {
  const current = form.state.values
  if (next.nodes !== current.nodes) form.setFieldValue('nodes', next.nodes)
  if (next.edges !== current.edges) form.setFieldValue('edges', next.edges)
}

export function useDraft(form: BuilderForm): Draft {
  return useStore(form.store, (state) => state.values)
}

// Changes not saved yet; reverting an edit by hand counts as no change.
export function useHasChanges(form: BuilderForm): boolean {
  return useStore(form.store, (state) => !state.isDefaultValue)
}

// A save was tried: every issue is shown from then on, touched or not.
export function useSaveAttempted(form: BuilderForm): boolean {
  return useStore(form.store, (state) => state.submissionAttempts > 0)
}
