import type { Run } from '@area/shared/api/types'
import { Link } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import { StatusBadge } from '@/components/ui-kit/status-badge'
import { useStepNames } from '@/features/builder/builder-context'
import { TEST_HEADING_ID } from '@/features/builder/dom-ids'
import { formatDuration } from '@/features/runs/run-cells'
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
      <div className="flex flex-col gap-1">
        <h2
          id={TEST_HEADING_ID}
          tabIndex={-1}
          className="font-heading text-2xl font-extrabold tracking-tight"
        >
          {t('builder.test.title')}
        </h2>
        <p className="max-w-prose text-sm text-muted-foreground">{t('builder.test.intro')}</p>
      </div>
      {/* Announces each change of state of the run. */}
      <p role="status" className="flex flex-wrap items-center gap-2">
        {run ? <RunSummary run={run} /> : !error && t('builder.test.summary.queued')}
      </p>
      {error ? <FormAlert message={apiErrorMessage(t, error)} /> : null}
      {!run && !error && <TextSkeleton lines={3} />}
      {run && <RunSteps run={run} />}
      {!test.live && run && (
        <p className="text-xs text-muted-foreground">{t('builder.test.polling')}</p>
      )}
      {run && (
        <Link
          to="/runs/$runId"
          params={{ runId: run.id }}
          className="self-start text-sm font-semibold underline underline-offset-4"
        >
          {t('builder.test.details')}
        </Link>
      )}
    </section>
  )
}

// The badge carries the state; the sentence adds what it does not say.
function RunSummary({ run }: { run: Run }) {
  const { t } = useTranslation()
  let sentence: string | null = null
  if (run.status === 'queued') sentence = t('builder.test.summary.queued')
  else if (run.status === 'running') sentence = t('builder.test.summary.running')
  else if (run.durationMs !== null) {
    sentence = t('builder.test.summary.finished', { duration: formatDuration(t, run.durationMs) })
  }

  return (
    <>
      <StatusBadge status={run.status} />
      {sentence && <span className="text-sm text-muted-foreground">{sentence}</span>}
    </>
  )
}

function RunSteps({ run }: { run: Run }) {
  const { t } = useTranslation()
  const names = useStepNames()
  const failedAt = run.steps.findIndex((step) => step.status === 'failed')
  const runError = run.error
    ? run.error.nodeId
      ? t('builder.test.stepFailed', { step: names(run.error.nodeId).name })
      : t('builder.test.runFailed', { message: run.error.message })
    : undefined

  return (
    <>
      {runError && <FormAlert message={runError} />}
      <ol className="flex flex-col gap-2">
        {run.steps.map((step, index) => (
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
                  {formatDuration(t, step.durationMs)}
                </span>
              )}
            </div>
            {step.error && (
              <p className="text-sm text-destructive">
                {step.error.message}{' '}
                <span className="font-mono text-xs text-muted-foreground">{step.error.code}</span>
              </p>
            )}
            {step.status === 'skipped' && (
              <p className="text-sm text-muted-foreground">
                {failedAt !== -1 && index > failedAt
                  ? t('builder.test.skipped.stopped')
                  : t('builder.test.skipped.noData')}
              </p>
            )}
          </li>
        ))}
      </ol>
    </>
  )
}
