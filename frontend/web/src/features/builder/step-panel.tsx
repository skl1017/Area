import { useTranslation } from 'react-i18next'
import { useBuilder } from '@/features/builder/builder-context'
import { StepEditor } from '@/features/builder/step-editor'
import { StepPicker } from '@/features/builder/step-picker'

// The side panel (below the steps on small screens): the step being chosen,
// or the settings of the selected step.
export function StepPanel() {
  const { t } = useTranslation()
  const { pickerTarget, selectedId, draft } = useBuilder()
  const selected = selectedId && draft.nodes.some((node) => node.id === selectedId)

  return (
    <aside
      aria-label={t('builder.panel.label')}
      className="flex flex-col gap-4 rounded-lg border p-4"
    >
      {pickerTarget ? (
        <StepPicker target={pickerTarget} />
      ) : selected ? (
        <StepEditor key={selectedId} nodeId={selectedId} />
      ) : (
        <p className="text-muted-foreground">{t('builder.panel.empty')}</p>
      )}
    </aside>
  )
}
