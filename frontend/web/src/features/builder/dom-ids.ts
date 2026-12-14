// Element ids the builder moves the focus to after an edit.
export const STEPS_HEADING_ID = 'builder-steps-heading'
export const EDITOR_HEADING_ID = 'builder-editor-heading'
export const NAME_INPUT_ID = 'builder-name'
export const TEST_HEADING_ID = 'builder-test-heading'

export type StepControl = 'edit' | 'up' | 'down' | 'remove' | 'add'

export function stepControlId(nodeId: string, control: StepControl): string {
  return `step-${nodeId}-${control}`
}

export function inputId(nodeId: string, key: string): string {
  return `node-${nodeId}-input-${key}`
}

export function connectionInputId(nodeId: string): string {
  return `node-${nodeId}-connection`
}
export const PICKER_HEADING_ID = 'builder-picker-heading'
