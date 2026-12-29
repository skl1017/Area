// The header of the workflows page: also the route's pending and error
// frame, so it stays light (it ships with the first page load).
import type { WorkflowSummary } from '@area/shared/api/types'
import { Link } from '@tanstack/react-router'
import { PlusIcon, UploadIcon } from 'lucide-react'
import type { Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import { PageHeader } from '@/components/ui-kit/page-header'

export function CreateWorkflowButton({ label }: { label: string }) {
  return (
    <Button asChild variant="action" size="lg">
      <Link to="/workflows/new">
        <PlusIcon data-icon="inline-start" aria-hidden="true" />
        {label}
      </Link>
    </Button>
  )
}

// Names the first workflow of the page that cannot run until it is saved
// again; otherwise says what a workflow is.
export function WorkflowsHeader({
  ref,
  workflows,
  onImport,
}: {
  ref?: Ref<HTMLHeadingElement>
  workflows?: readonly WorkflowSummary[]
  // Absent on the pending frame, which has no button for it yet.
  onImport?: () => void
}) {
  const { t } = useTranslation()
  const stale = workflows?.find((workflow) => workflow.status === 'needs_update')
  return (
    <PageHeader
      ref={ref}
      title={t('workflows.title')}
      description={
        stale ? (
          <>
            <strong className="font-semibold text-destructive">“{stale.name}”</strong>{' '}
            {t('workflows.attention')}
          </>
        ) : (
          t('workflows.intro')
        )
      }
      actions={
        <>
          {onImport && (
            <Button variant="outline" size="lg" onClick={onImport}>
              <UploadIcon data-icon="inline-start" aria-hidden="true" />
              {t('workflows.import.button')}
            </Button>
          )}
          <CreateWorkflowButton label={t('workflows.create')} />
        </>
      }
    />
  )
}
