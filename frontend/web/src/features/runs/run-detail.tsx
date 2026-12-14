import type { Run, RunStep } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { ChevronRightIcon } from 'lucide-react'
import { type ReactNode, useId } from 'react'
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
    <div className="grid grid-cols-3 gap-4">
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="col-span-2 break-all">{children}</dd>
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
      <dl className="flex flex-col gap-4">
        <Field label={t('runs.detail.id')}>
          <span className="font-mono">{run.id}</span>
        </Field>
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
            <span className="font-mono">{run.triggerEventKey}</span>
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
          <Duration ms={run.durationMs} />
        </Field>
      </dl>
      <FormAlert
        message={
          run.error
            ? t('runs.detail.error', { code: run.error.code, message: run.error.message })
            : undefined
        }
      />
      {!live && <p className="text-xs text-muted-foreground">{t('runs.detail.polling')}</p>}
      <section aria-labelledby={stepsHeadingId} className="flex flex-col gap-3">
        <h2 id={stepsHeadingId} className="font-heading text-xl font-bold">
          {t('runs.detail.steps')}
        </h2>
        {run.steps.length === 0 ? (
          <p className="text-muted-foreground">{t('runs.detail.noSteps')}</p>
        ) : (
          <ol className="flex flex-col gap-3">
            {run.steps.map((step) => (
              <RunStepItem key={step.nodeId} step={step} />
            ))}
          </ol>
        )}
      </section>
    </div>
  )
}

function RunStepItem({ step }: { step: RunStep }) {
  const { t } = useTranslation()
  const label = useNodeLabel(step.nodeType)

  return (
    <li className="flex flex-col gap-2 rounded-lg border p-4">
      <div className="flex flex-wrap items-center gap-2">
        {label === null ? <TextSkeleton lines={1} /> : <h3 className="font-medium">{label}</h3>}
        <span className="font-mono text-xs text-muted-foreground">{step.nodeId}</span>
        <StatusBadge status={step.status} />
        {step.attempt > 1 && (
          <span className="text-xs text-muted-foreground">
            {t('runs.detail.attempt', { attempt: step.attempt })}
          </span>
        )}
        {step.durationMs !== null && (
          <span className="text-xs text-muted-foreground">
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
      <StepItems label={t('runs.detail.inputs')} items={step.itemsIn} />
      <StepItems label={t('runs.detail.outputs')} items={step.itemsOut} />
    </li>
  )
}

function StepItems({ label, items }: { label: string; items: RunStep['itemsIn'] }) {
  const { t } = useTranslation()

  return (
    <Collapsible className="flex flex-col gap-2">
      <CollapsibleTrigger asChild>
        <Button
          variant="ghost"
          size="sm"
          className="group self-start"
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
      <CollapsibleContent>
        <pre className="max-h-96 overflow-auto rounded-md bg-muted p-3 font-mono text-xs">
          {JSON.stringify(items, null, 2)}
        </pre>
      </CollapsibleContent>
    </Collapsible>
  )
}
