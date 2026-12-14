import { workflowErrorKey } from '@area/shared/i18n'
import { CircleAlertIcon } from 'lucide-react'
import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Button } from '@/components/ui/button'
import { useBuilder, useStepNames } from '@/features/builder/builder-context'
import { EDITOR_HEADING_ID } from '@/features/builder/dom-ids'

// The list of problems after a refused save: those of the workflow itself,
// then one entry per step with a button that opens it. Focused after the
// save, so it is read first.
export function IssueSummary({ ref }: { ref?: Ref<HTMLDivElement> }) {
  const { t } = useTranslation()
  const { draft, issues, select, focusLater } = useBuilder()
  const names = useStepNames()
  const general = issues.ofNode(null)
  const steps = draft.nodes
    .map((node) => ({ id: node.id, count: issues.ofNode(node.id).length }))
    .filter((step) => step.count > 0)
  const unknownSteps = issues.all.filter(
    (issue) => issue.nodeId !== null && !draft.nodes.some((node) => node.id === issue.nodeId),
  )
  const empty = general.length === 0 && steps.length === 0 && unknownSteps.length === 0

  return (
    <div ref={ref} tabIndex={-1} role="alert">
      {!empty && (
        <Alert variant="destructive" role="none">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t('builder.issues.title', { count: issues.all.length })}</AlertTitle>
          <AlertDescription>
            <ul className="flex list-disc flex-col gap-1 pl-4">
              {[...general, ...unknownSteps].map((issue) => (
                <li key={`${issue.code}-${issue.field}-${issue.edgeIndex}-${issue.nodeId}`}>
                  {t(workflowErrorKey(issue.code))}
                </li>
              ))}
              {steps.map((step) => (
                <li key={step.id}>
                  <Button
                    variant="link"
                    className="h-auto p-0 text-destructive underline"
                    onClick={() => {
                      select(step.id)
                      focusLater(EDITOR_HEADING_ID)
                    }}
                  >
                    {t('builder.issues.step', { name: names(step.id).name, count: step.count })}
                  </Button>
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}
    </div>
  )
}
