import { type AllowedReference, allowedReferences } from '@area/shared/workflow'
import { BracesIcon } from 'lucide-react'
import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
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

  if (references.length === 0) return null

  function outputLabel(reference: AllowedReference): string {
    return reference.labelKey ? label(reference.labelKey, reference.key) : reference.key
  }

  function insert(reference: AllowedReference) {
    const [start, end] = caretRange(document.getElementById(inputElementId), text)
    onChange(text.slice(0, start) + reference.template + text.slice(end))
    caret.current = start + reference.template.length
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
            <CommandEmpty>{t('builder.references.noMatch')}</CommandEmpty>
            {byStep(references).map(([stepId, group]) => {
              const step = names(stepId).name
              return (
                <CommandGroup key={stepId} heading={step}>
                  {group.map((reference) => (
                    <CommandItem
                      key={reference.template}
                      value={`${step} ${outputLabel(reference)} ${reference.template}`}
                      onSelect={() => insert(reference)}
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
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  )
}
