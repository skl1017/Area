import type { CatalogNode, CatalogService } from '@area/shared/api/types'
import {
  ancestorsOf,
  type CatalogIndex,
  canAddCondition,
  type Draft,
  isCondition,
} from '@area/shared/workflow'
import { XIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { ServiceChip } from '@/components/ui-kit/service-chip'
import { type PickerTarget, useBuilder } from '@/features/builder/builder-context'
import { PICKER_HEADING_ID } from '@/features/builder/dom-ids'
import { useStepActions } from '@/features/builder/use-step-actions'

const KINDS: Record<PickerTarget['kind'], readonly CatalogNode['kind'][]> = {
  trigger: ['trigger'],
  step: ['reaction', 'condition'],
}

type ServiceGroup = { service: CatalogService; nodes: CatalogNode[] }

// The nodes of some kinds, by service, in the order of the catalog.
function groupByService(
  catalog: CatalogIndex,
  kinds: readonly CatalogNode['kind'][],
): ServiceGroup[] {
  const groups = new Map<string, ServiceGroup>()
  for (const { service, node } of catalog.values()) {
    if (!kinds.includes(node.kind)) continue
    const group = groups.get(service.id) ?? { service, nodes: [] }
    group.nodes.push(node)
    groups.set(service.id, group)
  }
  return [...groups.values()]
}

// A condition may only go where no condition is above it, once per workflow.
function conditionAllowed(draft: Draft, catalog: CatalogIndex, target: PickerTarget): boolean {
  if (target.kind !== 'step' || !canAddCondition(draft, { catalog })) return false
  const above = [target.after, ...ancestorsOf(draft.edges, target.after)]
  return !above.some((id) => isCondition(catalog, draft, id))
}

// The steps the catalog offers for a place in the workflow, by service. It
// replaces the editor in the side panel, so choosing one opens its editor.
export function StepPicker({ target }: { target: PickerTarget }) {
  const { t } = useTranslation()
  const { draft, catalog, label, closePicker } = useBuilder()
  const actions = useStepActions()
  const withCondition = conditionAllowed(draft, catalog, target)
  const services = groupByService(catalog, KINDS[target.kind])

  return (
    <section aria-labelledby={PICKER_HEADING_ID} className="flex flex-col gap-4">
      <div className="flex items-start justify-between gap-2">
        <h2
          id={PICKER_HEADING_ID}
          tabIndex={-1}
          className="font-heading text-2xl font-extrabold tracking-tight"
        >
          {target.kind === 'trigger'
            ? t('builder.picker.triggerTitle')
            : t('builder.picker.stepTitle')}
        </h2>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={t('actions.cancel')}
          onClick={closePicker}
        >
          <XIcon aria-hidden="true" />
        </Button>
      </div>
      {services.length === 0 && <p>{t('builder.picker.empty')}</p>}
      {services.map(({ service, nodes }) => {
        const headingId = `picker-service-${service.id}`
        return (
          <section key={service.id} aria-labelledby={headingId} className="flex flex-col gap-2.5">
            <h3 id={headingId} className="flex items-center gap-2.5 font-bold">
              <ServiceChip
                serviceId={service.id}
                name={label(service.nameKey, service.id)}
                size="sm"
              />
              {label(service.nameKey, service.id)}
            </h3>
            <ul className="flex flex-col gap-2">
              {nodes.map((node) => {
                const blocked = node.kind === 'condition' && !withCondition
                const descriptionId = `picker-node-${node.type}`
                return (
                  <li key={node.type} className="flex flex-col gap-1">
                    <Button
                      variant="outline"
                      className="h-auto justify-start rounded-xl py-2.5 text-left whitespace-normal"
                      disabled={blocked}
                      aria-describedby={descriptionId}
                      onClick={() => actions.add(target, node.type)}
                    >
                      {label(node.nameKey, node.type)}
                    </Button>
                    <p id={descriptionId} className="px-1 text-sm text-muted-foreground">
                      {blocked
                        ? t('builder.picker.conditionBlocked')
                        : label(node.descriptionKey, '')}
                    </p>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
    </section>
  )
}
