import type { Run, RunStep } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { cn } from 'cn'
import { ChevronRightIcon } from 'lucide-react'
import { type CSSProperties, type ReactNode, useId } from 'react'
import { useTranslation } from 'react-i18next'
import { workflowQuery } from '@/api/workflows'
import { Button } from '@/components/ui/button'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import { DateTime } from '@/components/ui-kit/date-time'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { TextSkeleton } from '@/components/ui-kit/skeletons'
import { StatusBadge } from '@/components/ui-kit/status-badge'
import { TextLink } from '@/components/ui-kit/text-link'
import { Duration, ModeLabel, WorkflowName } from '@/features/runs/run-cells'
import { useNodeLabel } from '@/hooks/use-node-labels'
import { currentLanguage } from '@/i18n'

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 border-b pb-3.5 last:border-0 last:pb-0">
      <dt className="text-sm text-muted-foreground">{label}</dt>
      <dd className="font-medium break-all">{children}</dd>
    </div>
  )
}

function WorkflowLink({ workflowId }: { workflowId: string }) {
  const workflow = useQuery(workflowQuery(workflowId))
  if (!workflow.data) return <WorkflowName workflowId={workflowId} />
  return (
    <TextLink to="/workflows/$workflowId" params={{ workflowId }}>
      {workflow.data.name}
    </TextLink>
  )
}

export function RunDetail({ run, live }: { run: Run; live: boolean }) {
  const { t } = useTranslation()
  const language = currentLanguage()
  const stepsHeadingId = useId()

  return (
    <div className="flex flex-col gap-6">
      <FormAlert
        message={
          run.error
            ? t('runs.detail.error', { code: run.error.code, message: run.error.message })
            : undefined
        }
      />
      <div className="grid items-start gap-8 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section aria-labelledby={stepsHeadingId} className="flex min-w-0 flex-col gap-5">
          <h2 id={stepsHeadingId} className="font-heading text-2xl font-extrabold tracking-tight">
            {t('runs.detail.steps')}
          </h2>
          {run.steps.length === 0 ? (
            <p className="text-muted-foreground">{t('runs.detail.noSteps')}</p>
          ) : (
            <ol className="flex flex-col">
              {run.steps.map((step, index) => (
                <RunStepItem
                  key={step.nodeId}
                  step={step}
                  index={index}
                  last={index === run.steps.length - 1}
                />
              ))}
            </ol>
          )}
          {!live && <p className="text-sm text-muted-foreground">{t('runs.detail.polling')}</p>}
        </section>
        <aside className="rounded-2xl bg-card p-6 shadow-sheet lg:sticky lg:top-8">
          <dl className="flex flex-col gap-3.5">
            <Field label={t('runs.detail.status')}>
              <span aria-live="polite">
                <StatusBadge status={run.status} />
              </span>
            </Field>
            <Field label={t('runs.detail.workflow')}>
              <WorkflowLink workflowId={run.workflowId} />
            </Field>
            <Field label={t('runs.detail.version')}>{run.workflowVersion}</Field>
            <Field label={t('runs.detail.mode')}>
              <ModeLabel mode={run.mode} />
            </Field>
            {run.triggerEventKey !== null && (
              <Field label={t('runs.detail.event')}>
                <span className="font-mono text-sm">{run.triggerEventKey}</span>
              </Field>
            )}
            <Field label={t('runs.detail.created')}>
              <DateTime date={run.createdAt} language={language} />
            </Field>
            {run.startedAt !== null && (
              <Field label={t('runs.detail.started')}>
                <DateTime date={run.startedAt} language={language} />
              </Field>
            )}
            {run.finishedAt !== null && (
              <Field label={t('runs.detail.finished')}>
                <DateTime date={run.finishedAt} language={language} />
              </Field>
            )}
            <Field label={t('runs.detail.duration')}>
              <span className="tabular-nums">
                <Duration ms={run.durationMs} />
              </span>
            </Field>
            <Field label={t('runs.detail.id')}>
              <span className="font-mono text-xs font-normal">{run.id}</span>
            </Field>
          </dl>
        </aside>
      </div>
    </div>
  )
}

const STEM: Record<RunStep['status'], string> = {
  pending: 'bg-border',
  running: 'bg-running',
  succeeded: 'bg-success',
  failed: 'bg-destructive',
  skipped: 'bg-border',
}

// One step on the run's stem: its dot and the stretch of stem below it take
// the step's status colour, so the stem fills as the run goes.
function RunStepItem({ step, index, last }: { step: RunStep; index: number; last: boolean }) {
  const { t } = useTranslation()
  const label = useNodeLabel(step.nodeType)

  return (
    <li
      className="grid animate-rise grid-cols-[2rem_minmax(0,1fr)] gap-x-3"
      style={{ animationDelay: `${Math.min(index, 8) * 60}ms` } satisfies CSSProperties}
    >
      <span aria-hidden="true" className="flex flex-col items-center pt-5">
        <span className="grid size-8 shrink-0 place-items-center rounded-full bg-card text-xs font-extrabold shadow-sheet">
          {index + 1}
        </span>
        {!last && (
          <span
            className={cn(
              'my-1 w-1 flex-1 rounded-full transition-colors duration-500',
              STEM[step.status],
            )}
          />
        )}
      </span>
      <div
        className={cn('flex flex-col gap-3 rounded-2xl bg-card p-5 shadow-sheet', !last && 'mb-4')}
      >
        <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
          {label === null ? (
            <TextSkeleton lines={1} />
          ) : (
            <h3 className="text-lg font-bold tracking-tight">{label}</h3>
          )}
          <StatusBadge status={step.status} />
          <span className="font-mono text-xs text-muted-foreground">{step.nodeId}</span>
          {step.attempt > 1 && (
            <span className="text-xs text-muted-foreground">
              {t('runs.detail.attempt', { attempt: step.attempt })}
            </span>
          )}
          {step.durationMs !== null && (
            <span className="text-sm text-muted-foreground tabular-nums">
              <Duration ms={step.durationMs} />
            </span>
          )}
        </div>
        {step.error && (
          <p className="text-sm text-destructive">
            {t('runs.detail.stepError', { code: step.error.code, message: step.error.message })}
          </p>
        )}
        {step.truncated && (
          <p className="text-xs text-muted-foreground">{t('runs.detail.truncated')}</p>
        )}
        <div className="flex flex-wrap gap-x-2">
          <StepItems label={t('runs.detail.inputs')} items={step.itemsIn} />
          <StepItems label={t('runs.detail.outputs')} items={step.itemsOut} />
        </div>
      </div>
    </li>
  )
}

function StepItems({ label, items }: { label: string; items: RunStep['itemsIn'] }) {
  const { t } = useTranslation()

  return (
    <Collapsible className="flex w-full flex-col gap-2 data-[state=open]:order-last">
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="group self-start -ml-2"
          disabled={items.length === 0}
        >
          <ChevronRightIcon
            data-icon="inline-start"
            aria-hidden="true"
            className="transition-transform group-data-[state=open]:rotate-90"
          />
          {label} · {t('runs.detail.items', { count: items.length })}
        </Button>
      </CollapsibleTrigger>
      <CollapsibleContent className="overflow-hidden data-[state=closed]:animate-collapsible-up data-[state=open]:animate-collapsible-down">
        <pre className="max-h-96 overflow-auto rounded-xl bg-secondary p-4 font-mono text-xs leading-relaxed">
          {JSON.stringify(items, null, 2)}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  )
}
