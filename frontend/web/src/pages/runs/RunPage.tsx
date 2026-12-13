import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useParams } from 'react-router'
import { errorKey } from '../../api/problem'
import { type RunStep, useRun, useWorkflowNames } from '../../api/runs'
import { StatusLabel } from './StatusLabel'
import { useFormat } from './format'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap gap-x-2">
      <dt className="font-bold">{label}</dt>
      <dd>{children}</dd>
    </div>
  )
}

// Items are shown as JSON text: React escapes it, and secret inputs already
// come as "***" from the server.
function Items({ label, items }: { label: string; items: RunStep['itemsIn'] }) {
  return (
    <details>
      <summary className="cursor-pointer">{label}</summary>
      <pre className="overflow-x-auto rounded border border-border p-2 text-sm">
        {JSON.stringify(items, null, 2)}
      </pre>
    </details>
  )
}

function Step({ step }: { step: RunStep }) {
  const { t } = useTranslation()
  const format = useFormat()

  return (
    <li className="flex flex-col gap-2 rounded border border-border p-4">
      <h3 className="text-xl font-bold">
        {step.nodeType} <span className="font-normal">({step.nodeId})</span>
      </h3>
      <dl className="flex flex-col gap-1">
        <Field label={t('runs.fields.status')}>
          <StatusLabel status={step.status} />
        </Field>
        <Field label={t('runs.fields.attempt')}>{step.attempt}</Field>
        <Field label={t('runs.fields.duration')}>{format.duration(step.durationMs)}</Field>
      </dl>
      {step.error && (
        <p className="text-danger">
          {t('runs.stepError', { code: step.error.code, message: step.error.message })}{' '}
          {step.error.retryable ? t('runs.retryable') : t('runs.notRetryable')}
        </p>
      )}
      {step.truncated && <p>{t('runs.truncated')}</p>}
      <Items label={t('runs.inputs', { count: step.itemsIn.length })} items={step.itemsIn} />
      <Items label={t('runs.outputs', { count: step.itemsOut.length })} items={step.itemsOut} />
    </li>
  )
}

// One run and its steps, in execution order. Polled while it is not finished.
export function RunPage() {
  const { t } = useTranslation()
  const format = useFormat()
  const { runId = '' } = useParams()
  const run = useRun(runId)
  const workflowName = useWorkflowNames()

  const back = (
    <Link to="/runs" className="underline">
      {t('runs.back')}
    </Link>
  )

  if (run.isPending) return <p role="status">{t('runs.loading')}</p>
  if (run.isError) {
    const notFound = run.error.problem?.status === 404 || run.error.problem?.status === 422
    return (
      <div className="flex flex-col gap-4">
        <p role="alert" className="text-danger">
          {notFound ? t('runs.notFound') : t(errorKey(run.error))}
        </p>
        {back}
      </div>
    )
  }

  const data = run.data
  return (
    <article className="flex flex-col gap-4" aria-labelledby="run-title">
      {back}
      <h1 id="run-title" className="text-3xl font-bold">
        {t('runs.runTitle', { name: workflowName(data.workflowId) })}
      </h1>
      <dl className="flex flex-col gap-1">
        <Field label={t('runs.fields.status')}>
          <StatusLabel status={data.status} />
        </Field>
        <Field label={t('runs.fields.mode')}>{t(`runs.mode.${data.mode}`)}</Field>
        <Field label={t('runs.fields.version')}>{data.workflowVersion}</Field>
        <Field label={t('runs.fields.createdAt')}>{format.date(data.createdAt)}</Field>
        <Field label={t('runs.fields.startedAt')}>{format.date(data.startedAt)}</Field>
        <Field label={t('runs.fields.finishedAt')}>{format.date(data.finishedAt)}</Field>
        <Field label={t('runs.fields.duration')}>{format.duration(data.durationMs)}</Field>
        {data.triggerEventKey && (
          <Field label={t('runs.fields.event')}>{data.triggerEventKey}</Field>
        )}
      </dl>
      {data.error && (
        <p role="alert" className="text-danger">
          {t('runs.runError', {
            node: data.error.nodeId ?? '—',
            code: data.error.code,
            message: data.error.message,
          })}
        </p>
      )}

      <h2 className="text-2xl font-bold">{t('runs.steps')}</h2>
      {data.steps.length === 0 ? (
        <p>{t('runs.noSteps')}</p>
      ) : (
        <ol className="flex flex-col gap-4">
          {data.steps.map((step) => (
            <Step key={step.nodeId} step={step} />
          ))}
        </ol>
      )}
    </article>
  )
}
