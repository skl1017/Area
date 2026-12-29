import type { Workflow } from '@area/shared/api/types'
import { PlayIcon, SaveIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { Field, FieldLabel } from '@/components/ui/field'
import { Switch } from '@/components/ui/switch'
import { PendingIcon } from '@/components/ui-kit/pending-icon'
import { useSetWorkflowEnabled, useTestWorkflow } from '@/features/workflows/mutations'

type BuilderToolbarProps = {
  // The saved workflow; absent until the first save.
  workflow: Workflow | undefined
  hasChanges: boolean
  saving: boolean
  onSave: () => void
  onTestStarted: (runId: string) => void
}

const TEST_HINT_ID = 'builder-test-hint'

// Save, enable, test. Enabling and testing act on the saved version, so they
// wait for the changes to be saved, and for a version that needs an update to
// be saved again (409 WORKFLOW_NEEDS_UPDATE otherwise).
export function BuilderToolbar({
  workflow,
  hasChanges,
  saving,
  onSave,
  onTestStarted,
}: BuilderToolbarProps) {
  const { t } = useTranslation()
  const setEnabled = useSetWorkflowEnabled()
  const test = useTestWorkflow()
  const needsUpdate = workflow?.status === 'needs_update'
  const testBlocked = !workflow
    ? t('builder.toolbar.saveFirst')
    : needsUpdate
      ? t('builder.toolbar.needsUpdate')
      : hasChanges
        ? t('builder.toolbar.unsaved')
        : undefined

  return (
    <div className="flex flex-col items-end gap-2">
      <div className="flex flex-wrap items-center justify-end gap-3">
        {workflow && (
          <Field orientation="horizontal" className="w-auto">
            <Switch
              id="builder-enabled"
              checked={workflow.enabled}
              disabled={setEnabled.isPending || (needsUpdate && !workflow.enabled)}
              onCheckedChange={(enabled) => setEnabled.mutate({ workflowId: workflow.id, enabled })}
            />
            <FieldLabel htmlFor="builder-enabled">{t('builder.toolbar.enabled')}</FieldLabel>
          </Field>
        )}
        <Button
          variant="outline"
          disabled={testBlocked !== undefined || test.isPending}
          aria-describedby={testBlocked ? TEST_HINT_ID : undefined}
          onClick={() => {
            if (!workflow) return
            test.mutate(
              { workflowId: workflow.id, triggerType: workflow.trigger.type },
              { onSuccess: ({ runId }) => onTestStarted(runId) },
            )
          }}
        >
          {test.isPending ? (
            <PendingIcon />
          ) : (
            <PlayIcon data-icon="inline-start" aria-hidden="true" />
          )}
          {t('builder.toolbar.test')}
        </Button>
        <Button disabled={saving} onClick={onSave}>
          {saving ? <PendingIcon /> : <SaveIcon data-icon="inline-start" aria-hidden="true" />}
          {t('builder.toolbar.save')}
        </Button>
      </div>
      {testBlocked && (
        <p id={TEST_HINT_ID} className="text-sm text-muted-foreground">
          {testBlocked}
        </p>
      )}
    </div>
  )
}
