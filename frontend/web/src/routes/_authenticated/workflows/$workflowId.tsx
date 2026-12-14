import { createFileRoute, type ErrorComponentProps } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { catalogQuery, catalogTranslationsQuery } from '@/api/catalog'
import { connectionsQuery } from '@/api/connections'
import { workflowQuery } from '@/api/workflows'
import { PageHeader } from '@/components/ui-kit/page-header'
import { RouteError } from '@/components/ui-kit/route-error'
import { FormSkeleton } from '@/components/ui-kit/skeletons'
import { EditWorkflowBuilder } from '@/features/builder/workflow-builder'
import { currentLanguage } from '@/i18n'

export const Route = createFileRoute('/_authenticated/workflows/$workflowId')({
  loader: async ({ context: { queryClient }, params: { workflowId } }) => {
    // The account pickers show a skeleton until the connections arrive.
    void queryClient.prefetchQuery(connectionsQuery())
    await Promise.all([
      // Never a cached copy: the editor saves over the latest version.
      queryClient.fetchQuery({ ...workflowQuery(workflowId), staleTime: 0 }),
      queryClient.ensureQueryData(catalogQuery()),
      // Without translations the builder shows ids: not a reason to fail.
      queryClient
        .ensureQueryData(catalogTranslationsQuery(currentLanguage()))
        .catch((error: unknown) => console.warn('Catalog translations unavailable', error)),
    ])
  },
  pendingComponent: EditWorkflowPending,
  errorComponent: EditWorkflowError,
  component: EditWorkflowPage,
})

function EditWorkflowPage() {
  const { workflowId } = Route.useParams()
  // A new workflow opened here after its first save starts a fresh builder.
  return <EditWorkflowBuilder key={workflowId} workflowId={workflowId} />
}

function EditWorkflowPending() {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader title={t('builder.editTitle')} />
      <FormSkeleton fields={3} />
    </>
  )
}

function EditWorkflowError({ error }: ErrorComponentProps) {
  const { t } = useTranslation()
  return <RouteError title={t('builder.editTitle')} error={error} />
}
