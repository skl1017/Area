// The static and empty parts of the workflows page.
import { Link } from '@tanstack/react-router'
import { PlusIcon } from 'lucide-react'
import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { EmptyContent, EmptyDescription, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import { PageHeader } from '@/components/ui-kit/page-header'

function CreateWorkflowButton({ label }: { label: string }) {
  return (
    <Button asChild>
      <Link to="/workflows/new">
        <PlusIcon data-icon="inline-start" aria-hidden="true" />
        {label}
      </Link>
    </Button>
  )
}

export function WorkflowsHeader({ ref }: { ref?: Ref<HTMLHeadingElement> }) {
  const { t } = useTranslation()
  return (
    <PageHeader
      ref={ref}
      title={t('workflows.title')}
      description={t('workflows.intro')}
      actions={<CreateWorkflowButton label={t('workflows.create')} />}
    />
  )
}

// The content of the table's empty state when the user has no workflow.
export function NoWorkflow() {
  const { t } = useTranslation()
  return (
    <>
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
