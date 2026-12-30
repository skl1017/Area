import {
  type AllowedReference,
  allowedReferences,
  type SampleReference,
  sampleReferences,
  webhookBodySources,
} from '@area/shared/workflow'
import { useQuery } from '@tanstack/react-query'
import { BracesIcon } from 'lucide-react'
import { useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { webhookSamplesQuery } from '@/api/webhooks'
import { Button } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@/components/ui/command'
import { Popover, PopoverContent, PopoverTrigger } from '@/components/ui/popover'
import { useBuilder, useStepNames } from '@/features/builder/builder-context'

type ReferencePickerProps = {
  nodeId: string
  // The text input the reference goes into, at its caret.
  inputElementId: string
  inputLabel: string
  text: string
  onChange: (text: string) => void
}

function caretRange(element: HTMLElement | null, text: string): [number, number] {
  if (element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement) {
    return [element.selectionStart ?? text.length, element.selectionEnd ?? text.length]
  }
  return [text.length, text.length]
}

function byStep(references: readonly AllowedReference[]): [string, AllowedReference[]][] {
  const groups = new Map<string, AllowedReference[]>()
  for (const reference of references) {
    const group = groups.get(reference.nodeId) ?? []
    group.push(reference)
    groups.set(reference.nodeId, group)
  }
  return [...groups.entries()]
}

function byEvent(references: readonly SampleReference[]): [string, SampleReference[]][] {
  const groups = new Map<string, SampleReference[]>()
  for (const reference of references) {
    const group = groups.get(reference.event) ?? []
    group.push(reference)
    groups.set(reference.event, group)
  }
  return [...groups.entries()].sort(([a], [b]) => a.localeCompare(b))
}

function insertAtCaret(
  inputElementId: string,
  text: string,
  template: string,
  onChange: (text: string) => void,
  caret: { current: number | null },
) {
  const [start, end] = caretRange(document.getElementById(inputElementId), text)
  onChange(text.slice(0, start) + template + text.slice(end))
  caret.current = start + template.length
}

// Inserts `{{ nodeId.key }}` into a templatable input. Only the outputs the
// step may use are offered: those of the steps before it (its ancestors),
// with the keys they declare. Nothing is ever evaluated.
export function ReferencePicker({
  nodeId,
  inputElementId,
  inputLabel,
  text,
  onChange,
}: ReferencePickerProps) {
  const { t } = useTranslation()
  const { draft, catalog, label } = useBuilder()
  const names = useStepNames()
  const [open, setOpen] = useState(false)
  const caret = useRef<number | null>(null)
  const references = allowedReferences(draft, { catalog, nodeId })
  const bodySources = useMemo(
    () => webhookBodySources(draft, { catalog, nodeId }),
    [draft, catalog, nodeId],
  )
  const webhookId = bodySources[0]?.webhookId
  const samples = useQuery({
    ...webhookSamplesQuery(webhookId ?? ''),
    enabled: open && webhookId !== undefined,
  })
  const sampleRefs = useMemo(
    () =>
      bodySources.length > 0 && samples.data
        ? sampleReferences(bodySources, samples.data.items)
        : [],
    [bodySources, samples.data],
  )

  const awaitingSamples =
    open &&
    bodySources.length > 0 &&
    !samples.isPending &&
    !samples.isError &&
    sampleRefs.length === 0

  if (references.length === 0 && bodySources.length === 0) return null

  function outputLabel(reference: AllowedReference): string {
    return reference.labelKey ? label(reference.labelKey, reference.key) : reference.key
  }

  function insertCatalog(reference: AllowedReference) {
    insertAtCaret(inputElementId, text, reference.template, onChange, caret)
    setOpen(false)
  }

  function insertSample(reference: SampleReference) {
    insertAtCaret(inputElementId, text, reference.template, onChange, caret)
    setOpen(false)
  }

  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="outline"
          size="sm"
          aria-label={t('builder.references.insertInto', { field: inputLabel })}
        >
          <BracesIcon data-icon="inline-start" aria-hidden="true" />
          {t('builder.references.insert')}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        className="w-80 p-0"
        align="end"
        onCloseAutoFocus={(event) => {
          // After an insert, back to the input, right after the reference.
          const position = caret.current
          const element = document.getElementById(inputElementId)
          if (position === null || !(element instanceof HTMLInputElement)) return
          event.preventDefault()
          caret.current = null
          element.focus()
          element.setSelectionRange(position, position)
        }}
      >
        <Command>
          <CommandInput
            placeholder={t('builder.references.search')}
            aria-label={t('builder.references.search')}
          />
          <CommandList>
            {awaitingSamples && (
              <p className="px-3 py-2 text-sm text-muted-foreground">
                {t('builder.references.samplesAwaiting')}
              </p>
            )}
            <CommandEmpty>{t('builder.references.noMatch')}</CommandEmpty>
            {byStep(references).map(([stepId, group]) => {
              const step = names(stepId).name
              return (
                <CommandGroup key={stepId} heading={step}>
                  {group.map((reference) => (
                    <CommandItem
                      key={reference.template}
                      value={`${step} ${outputLabel(reference)} ${reference.template}`}
                      onSelect={() => insertCatalog(reference)}
                    >
                      <span>{outputLabel(reference)}</span>
                      <span className="ml-auto font-mono text-xs text-muted-foreground">
                        {reference.template}
                      </span>
                    </CommandItem>
                  ))}
                </CommandGroup>
              )
            })}
            {byEvent(sampleRefs).map(([event, group]) => (
              <CommandGroup
                key={`sample-${event}`}
                heading={t('builder.references.sampleEvent', { event })}
              >
                {group.map((reference) => (
                  <CommandItem
                    key={reference.template}
                    value={`${event} ${reference.path} ${reference.preview} ${reference.template}`}
                    onSelect={() => insertSample(reference)}
                  >
                    <span className="truncate">{reference.path}</span>
                    <span className="ml-auto max-w-[45%] truncate font-mono text-xs text-muted-foreground">
                      {reference.preview}
                    </span>
                  </CommandItem>
                ))}
              </CommandGroup>
            ))}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
