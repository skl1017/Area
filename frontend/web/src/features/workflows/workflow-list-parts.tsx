// The empty state of the workflows table.

import { cn } from 'cn'
import { ArrowRightIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { CreateWorkflowButton } from '@/features/workflows/workflows-header'

// A workflow, drawn as the three steps of an example: what one looks like
// before the first is made.
function ExampleWorkflow() {
  const { t } = useTranslation()
  const steps = [
    t('workflows.empty.example.when'),
    t('workflows.empty.example.if'),
    t('workflows.empty.example.then'),
  ]
  const tones = [
    'bg-running text-foreground',
    'bg-primary-soft text-primary',
    'bg-success-soft text-success-foreground',
  ]
  return (
    <ol
      aria-label={t('workflows.empty.example.label')}
      className="flex flex-col items-center gap-2 lg:flex-row"
    >
      {steps.map((step, index) => (
        <li key={step} className="flex flex-col items-center gap-2 lg:flex-row">
          <span
            className={cn(
              'animate-rise rounded-full px-4 py-2 text-sm font-semibold whitespace-nowrap',
              tones[index],
            )}
            style={{ animationDelay: `${index * 120 + 150}ms` }}
          >
            {step}
          </span>
          {index < steps.length - 1 && (
            <ArrowRightIcon
              aria-hidden="true"
              className="size-4 rotate-90 text-muted-foreground lg:rotate-0"
            />
          )}
        </li>
      ))}
    </ol>
  )
}

// The content of the table's empty state when the user has no workflow.
export function NoWorkflow() {
  const { t } = useTranslation()
  return (
    <>
      <ExampleWorkflow />
      <EmptyHeader>
        <EmptyTitle>{t('workflows.empty.title')}</EmptyTitle>
        <EmptyDescription>{t('workflows.empty.description')}</EmptyDescription>
      </EmptyHeader>
      <EmptyContent>
        <CreateWorkflowButton label={t('workflows.createFirst')} />
      </EmptyContent>
    </>
  )
}
