import { MousePointerClickIcon } from 'lucide-react'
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
      className="flex flex-col gap-4 rounded-2xl bg-card p-6 shadow-sheet lg:sticky lg:top-8 lg:max-h-[calc(100dvh-4rem)] lg:overflow-y-auto"
    >
      {/* Rises in again each time the panel changes what it shows. */}
      <div
        key={pickerTarget ? 'picker' : selected ? selectedId : 'empty'}
        className="flex animate-rise flex-col gap-4"
      >
        {pickerTarget ? (
          <StepPicker target={pickerTarget} />
        ) : selected ? (
          <StepEditor key={selectedId} nodeId={selectedId} />
        ) : (
          <div className="flex flex-col items-start gap-3 py-6">
            <MousePointerClickIcon aria-hidden="true" className="size-8 text-primary" />
            <p className="text-lg text-muted-foreground">{t('builder.panel.empty')}</p>
          </div>
        )}
      </div>
    </aside>
  )
}
