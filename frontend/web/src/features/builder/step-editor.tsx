import { workflowErrorKey } from '@area/shared/i18n'
import { TRIGGER_ID, updateNode } from '@area/shared/workflow'
import { CircleAlertIcon, PlusIcon, Trash2Icon, XIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { FieldGroup } from '@/components/ui/field'
import { useBuilder, useStepNames } from '@/features/builder/builder-context'
import { ConnectionField } from '@/features/builder/connection-field'
import { EDITOR_HEADING_ID } from '@/features/builder/dom-ids'
import { InputField } from '@/features/builder/input-field'
import { nodeLevelIssues } from '@/features/builder/issues'
import { KindLabel } from '@/features/builder/step-badges'
import { useStepActions } from '@/features/builder/use-step-actions'

// The settings of the selected step: its account, then its inputs, all
// generated from the catalog.
export function StepEditor({ nodeId }: { nodeId: string }) {
  const { t } = useTranslation()
  const { draft, catalog, label, issues, edit, select, openPicker } = useBuilder()
  const names = useStepNames()
  const actions = useStepActions()
  const nodeIndex = draft.nodes.findIndex((node) => node.id === nodeId)
  const node = draft.nodes[nodeIndex]
  if (!node) return null
  const entry = catalog.get(node.type)
  const { name, service } = names(nodeId)
  const isTrigger = nodeId === TRIGGER_ID
  const problems = nodeLevelIssues(issues.ofNode(nodeId))
  const declared = new Set(entry?.node.inputs.map((input) => input.key) ?? [])
  const undeclared = Object.keys(node.config).filter(
    (key) => !declared.has(key) && node.config[key] !== undefined,
  )

  function dropValue(key: string) {
    edit(
      updateNode(draft, nodeId, (current) => ({
        ...current,
        config: Object.fromEntries(Object.entries(current.config).filter(([k]) => k !== key)),
      })),
    )
  }

  return (
    <section aria-labelledby={EDITOR_HEADING_ID} className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <div className="flex flex-col gap-1">
          <h2
            id={EDITOR_HEADING_ID}
            tabIndex={-1}
            className="font-heading text-2xl font-extrabold tracking-tight"
          >
            {name}
          </h2>
          <p className="flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
            {entry && <KindLabel kind={entry.node.kind} />}
            {service}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('builder.editor.close')}
          onClick={() => select(null)}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>

      {entry && <p className="text-sm">{label(entry.node.descriptionKey, '')}</p>}

      {problems.length > 0 && (
        <Alert variant="destructive">
          <CircleAlertIcon aria-hidden="true" />
          <AlertTitle>{t('builder.editor.problems')}</AlertTitle>
          <AlertDescription>
            <ul className="list-disc pl-4">
              {problems.map((problem) => (
                <li key={`${problem.code}-${problem.field}`}>
                  {t(workflowErrorKey(problem.code))}
                </li>
              ))}
            </ul>
          </AlertDescription>
        </Alert>
      )}

      {entry ? (
        <FieldGroup>
          {entry.node.requires && (
            <ConnectionField nodeId={nodeId} nodeIndex={nodeIndex} entry={entry} />
          )}
          {entry.node.inputs.map((input) => (
            <InputField key={input.key} nodeId={nodeId} nodeIndex={nodeIndex} input={input} />
          ))}
        </FieldGroup>
      ) : (
        <p>{t('builder.editor.unknownType', { type: node.type })}</p>
      )}

      {undeclared.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="font-bold">{t('builder.editor.unusedTitle')}</h3>
          <ul className="flex flex-col gap-2">
            {undeclared.map((key) => (
              <li key={key} className="flex items-center justify-between gap-2">
                <Badge variant="outline" className="font-mono">
                  {key}
                </Badge>
                <Button variant="outline" size="sm" onClick={() => dropValue(key)}>
                  {t('builder.editor.dropValue', { key })}
                </Button>
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="flex flex-wrap gap-2">
        {isTrigger ? (
          <Button variant="outline" onClick={() => openPicker({ kind: 'trigger' })}>
            {t('builder.actions.changeTrigger')}
          </Button>
        ) : (
          <Button variant="outline" onClick={() => actions.remove(nodeId)}>
            <Trash2Icon data-icon="inline-start" aria-hidden="true" />
            {t('builder.actions.remove')}
          </Button>
        )}
        {entry?.node.kind === 'condition' ? (
          (['true', 'false'] as const).map((branch) => (
            <Button
              key={branch}
              variant="outline"
              onClick={() => openPicker({ kind: 'step', after: nodeId, branch })}
            >
              <PlusIcon data-icon="inline-start" aria-hidden="true" />
              {t(branch === 'true' ? 'builder.actions.addIfTrue' : 'builder.actions.addIfFalse')}
            </Button>
          ))
        ) : (
          <Button variant="outline" onClick={() => openPicker({ kind: 'step', after: nodeId })}>
            <PlusIcon data-icon="inline-start" aria-hidden="true" />
            {t('builder.actions.addAfter')}
          </Button>
        )}
      </div>
    </section>
  )
}
