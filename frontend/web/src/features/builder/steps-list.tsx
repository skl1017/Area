import type { Branch } from '@area/shared/api/types'
import {
  attachTargets,
  type OutlineBranch,
  type OutlineStep,
  outline,
  TRIGGER_ID,
} from '@area/shared/workflow'
import { cn } from 'cn'
import { ArrowDownIcon, ArrowUpIcon, PencilIcon, PlusIcon, Trash2Icon } from 'lucide-react'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import {
  Empty,
  EmptyContent,
  EmptyDescription,
  EmptyHeader,
  EmptyTitle,
} from '@/components/ui/empty'
import { Field, FieldLabel } from '@/components/ui/field'
import { NativeSelect, NativeSelectOption } from '@/components/ui/native-select'
import { StatusBadge } from '@/components/ui-kit/status-badge'
import { useBuilder, useStepNames } from '@/features/builder/builder-context'
import { STEPS_HEADING_ID, stepControlId } from '@/features/builder/dom-ids'
import { IssueBadge, KindLabel } from '@/features/builder/step-badges'
import { useStepActions } from '@/features/builder/use-step-actions'

// The workflow as nested lists, every edit a button: the mode that works
// with a keyboard or a screen reader alone (ADR 0007), and the only one on
// small screens. It edits the same draft as the canvas.
export function StepsList() {
  const { t } = useTranslation()
  const { draft, catalog, openPicker } = useBuilder()
  const { main, loose } = outline(draft, { catalog })
  const last = main.at(-1)

  return (
    <section aria-labelledby={STEPS_HEADING_ID} className="flex flex-col gap-4">
      <h2 id={STEPS_HEADING_ID} tabIndex={-1} className="font-heading text-xl font-bold">
        {t('builder.list.title')}
      </h2>

      {main.length === 0 ? (
        <Empty className="border">
          <EmptyHeader>
            <EmptyTitle>{t('builder.list.noTrigger')}</EmptyTitle>
            <EmptyDescription>{t('builder.list.noTriggerHint')}</EmptyDescription>
          </EmptyHeader>
          <EmptyContent>
            <Button onClick={() => openPicker({ kind: 'trigger' })}>
              {t('builder.actions.chooseTrigger')}
            </Button>
          </EmptyContent>
        </Empty>
      ) : (
        <ol className="flex flex-col gap-3">
          {main.map((step) => (
            <StepItem key={step.id} step={step} />
          ))}
        </ol>
      )}

      {last && !last.branches && (
        <div>
          <Button variant="outline" onClick={() => openPicker({ kind: 'step', after: last.id })}>
            <PlusIcon data-icon="inline-start" aria-hidden="true" />
            {t('builder.actions.addStep')}
          </Button>
        </div>
      )}

      {loose.length > 0 && (
        <section aria-labelledby="builder-loose-heading" className="flex flex-col gap-3">
          <h3 id="builder-loose-heading" className="font-medium">
            {t('builder.list.looseTitle')}
          </h3>
          <p className="text-sm text-muted-foreground">{t('builder.list.looseHint')}</p>
          {loose.map((chain) => (
            <ol key={chain[0]?.id} className="flex flex-col gap-3">
              {chain.map((step, index) => (
                <StepItem key={step.id} step={step} looseHead={index === 0} />
              ))}
            </ol>
          ))}
        </section>
      )}
    </section>
  )
}

type StepItemProps = {
  step: OutlineStep
  // The first step of a loose chain: it can be attached somewhere.
  looseHead?: boolean
}

function StepItem({ step, looseHead = false }: StepItemProps) {
  const { t } = useTranslation()
  const { issues, selectedId, select, stepStatus, openPicker } = useBuilder()
  const names = useStepNames()
  const actions = useStepActions()
  const { name, service, kind } = names(step.id)
  const isTrigger = step.id === TRIGGER_ID
  const isCondition = kind === 'condition'
  const status = stepStatus(step.id)
  const selected = selectedId === step.id
  const issueCount = issues.ofNode(step.id).length
  const headingId = `step-${step.id}-name`
  // Two steps may share a name: their id tells them apart.
  const fullName = t('builder.list.stepName', { name, id: step.id })

  return (
    <li
      aria-label={fullName}
      className={cn(
        'flex flex-col gap-3 rounded-lg border bg-card p-3',
        selected && 'ring-2 ring-ring',
        issueCount > 0 && 'border-destructive',
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <h3 id={headingId} className="truncate font-medium">
            {name}
          </h3>
          <p className="truncate text-sm text-muted-foreground">
            {service} <span className="font-mono text-xs">{step.id}</span>
          </p>
        </div>
        {kind && <KindLabel kind={kind} />}
        <IssueBadge count={issueCount} />
        {status && <StatusBadge status={status} />}
      </div>

      <div className="flex flex-wrap gap-1">
        <Button
          id={stepControlId(step.id, 'edit')}
          variant={selected ? 'secondary' : 'outline'}
          size="sm"
          aria-pressed={selected}
          aria-label={t('builder.list.editStep', { name: fullName })}
          onClick={() => select(step.id)}
        >
          <PencilIcon data-icon="inline-start" aria-hidden="true" />
          {t('builder.list.edit')}
        </Button>
        {!isTrigger && !isCondition && (
          <>
            <Button
              id={stepControlId(step.id, 'up')}
              variant="ghost"
              size="icon-sm"
              aria-label={t('builder.list.moveUp', { name: fullName })}
              disabled={!actions.canMove(step.id, 'up')}
              onClick={() => actions.move(step.id, 'up')}
            >
              <ArrowUpIcon aria-hidden="true" />
            </Button>
            <Button
              id={stepControlId(step.id, 'down')}
              variant="ghost"
              size="icon-sm"
              aria-label={t('builder.list.moveDown', { name: fullName })}
              disabled={!actions.canMove(step.id, 'down')}
              onClick={() => actions.move(step.id, 'down')}
            >
              <ArrowDownIcon aria-hidden="true" />
            </Button>
          </>
        )}
        {!isCondition && (
          <Button
            id={stepControlId(step.id, 'add')}
            variant="ghost"
            size="icon-sm"
            aria-label={t('builder.list.addAfter', { name: fullName })}
            onClick={() => openPicker({ kind: 'step', after: step.id })}
          >
            <PlusIcon aria-hidden="true" />
          </Button>
        )}
        {!isTrigger && (
          <Button
            id={stepControlId(step.id, 'remove')}
            variant="ghost"
            size="icon-sm"
            aria-label={t('builder.list.remove', { name: fullName })}
            onClick={() => actions.remove(step.id)}
          >
            <Trash2Icon aria-hidden="true" />
          </Button>
        )}
      </div>

      {step.branches && (
        <div className="grid gap-3 sm:grid-cols-2">
          {step.branches.map((branch) => (
            <BranchSection key={branch.branch} conditionId={step.id} branch={branch} />
          ))}
        </div>
      )}

      {looseHead && <AttachControl nodeId={step.id} />}
    </li>
  )
}

function BranchSection({ conditionId, branch }: { conditionId: string; branch: OutlineBranch }) {
  const { t } = useTranslation()
  const { openPicker } = useBuilder()
  const headingId = `branch-${conditionId}-${branch.branch}`
  const last = branch.steps.at(-1)
  const label = t(BRANCH_LABEL[branch.branch])

  return (
    <section aria-labelledby={headingId} className="flex flex-col gap-2 rounded-md bg-muted/50 p-2">
      <h4 id={headingId} className="text-sm font-medium">
        {label}
      </h4>
      {branch.steps.length === 0 ? (
        <p className="text-sm text-muted-foreground">{t('builder.list.emptyBranch')}</p>
      ) : (
        <ol className="flex flex-col gap-2">
          {branch.steps.map((step) => (
            <StepItem key={step.id} step={step} />
          ))}
        </ol>
      )}
      <div>
        <Button
          variant="outline"
          size="sm"
          onClick={() =>
            openPicker(
              last && !last.branches
                ? { kind: 'step', after: last.id }
                : { kind: 'step', after: conditionId, branch: branch.branch },
            )
          }
        >
          <PlusIcon data-icon="inline-start" aria-hidden="true" />
          {t('builder.list.addToBranch', { branch: label })}
        </Button>
      </div>
    </section>
  )
}

const BRANCH_LABEL: Record<Branch, 'builder.branch.true' | 'builder.branch.false'> = {
  true: 'builder.branch.true',
  false: 'builder.branch.false',
}

// Links a loose step after a step whose next slot is free.
function AttachControl({ nodeId }: { nodeId: string }) {
  const { t } = useTranslation()
  const { draft, catalog } = useBuilder()
  const names = useStepNames()
  const actions = useStepActions()
  const [choice, setChoice] = useState('')
  const targets = attachTargets(draft, { catalog, nodeId })
  const id = `attach-${nodeId}`
  const target = choice === '' ? undefined : targets[Number(choice)]

  if (targets.length === 0) {
    return <p className="text-sm text-muted-foreground">{t('builder.list.cannotAttach')}</p>
  }

  return (
    <div className="flex flex-wrap items-end gap-2">
      <Field className="w-auto flex-1">
        <FieldLabel htmlFor={id}>{t('builder.list.attachAfter')}</FieldLabel>
        <NativeSelect
          id={id}
          className="w-full"
          value={choice}
          onChange={(event) => setChoice(event.target.value)}
        >
          <NativeSelectOption value="">{t('builder.fields.choose')}</NativeSelectOption>
          {targets.map((slot, index) => (
            <NativeSelectOption key={`${slot.from}-${slot.branch ?? ''}`} value={String(index)}>
              {slot.branch
                ? t('builder.list.attachSlotBranch', {
                    name: names(slot.from).name,
                    id: slot.from,
                    branch: t(BRANCH_LABEL[slot.branch]),
                  })
                : t('builder.list.attachSlot', { name: names(slot.from).name, id: slot.from })}
            </NativeSelectOption>
          ))}
        </NativeSelect>
      </Field>
      <Button disabled={!target} onClick={() => target && actions.attach(nodeId, target)}>
        {t('builder.list.attach')}
      </Button>
    </div>
  )
}
