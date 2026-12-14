import type { Run } from '@area/shared/api/types'
import { useTranslation } from 'react-i18next'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import { StatusBadge } from '@/components/ui-kit/status-badge'
import { useStepNames } from '@/features/builder/builder-context'
import { TEST_HEADING_ID } from '@/features/builder/dom-ids'
import type { FollowedRun } from '@/hooks/use-follow-run'
import { apiErrorMessage } from '@/lib/api-error'

// The test run being followed, step by step, as the Worker reports it.
export function TestRunPanel({ test }: { test: FollowedRun }) {
  const { t } = useTranslation()
  const { run, error } = test

  return (
    <section
      aria-labelledby={TEST_HEADING_ID}
      className="flex animate-rise flex-col gap-4 rounded-2xl bg-card p-6 shadow-sheet"
    >
      <h2
        id={TEST_HEADING_ID}
        tabIndex={-1}
        className="font-heading text-2xl font-extrabold tracking-tight"
      >
        {t('builder.test.title')}
      </h2>
      {/* Announces each change of state of the run. */}
      <p role="status" className="flex flex-wrap items-center gap-2">
        {run ? (
          <>
            {t('builder.test.runStatus')} <StatusBadge status={run.status} />
            {run.durationMs !== null && (
              <span className="text-sm text-muted-foreground">
                {t('builder.test.duration', { ms: run.durationMs })}
              </span>
            )}
          </>
        ) : (
          !error && t('builder.test.waiting')
        )}
      </p>
      {error ? <FormAlert message={apiErrorMessage(t, error)} /> : null}
      {!run && !error && <TextSkeleton lines={3} />}
      {run && <RunSteps run={run} />}
      {!test.live && run && (
        <p className="text-xs text-muted-foreground">{t('builder.test.polling')}</p>
      )}
    </section>
  )
}

function RunSteps({ run }: { run: Run }) {
  const { t } = useTranslation()
  const names = useStepNames()

  return (
    <>
      {run.error && (
        <FormAlert
          message={t('builder.test.runError', { code: run.error.code, message: run.error.message })}
        />
      )}
      <ol className="flex flex-col gap-2">
        {run.steps.map((step) => (
          <li
            key={step.nodeId}
            className="flex animate-rise flex-col gap-1 rounded-xl bg-secondary px-4 py-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{names(step.nodeId).name}</span>
              <span className="font-mono text-xs text-muted-foreground">{step.nodeId}</span>
              <StatusBadge status={step.status} />
              {step.durationMs !== null && (
                <span className="text-xs text-muted-foreground">
                  {t('builder.test.duration', { ms: step.durationMs })}
                </span>
              )}
            </div>
            {step.error && (
              <p className="text-sm text-destructive">
                {t('builder.test.stepError', {
                  code: step.error.code,
                  message: step.error.message,
                })}
              </p>
            )}
          </li>
        ))}
      </ol>
    </>
  )
}
