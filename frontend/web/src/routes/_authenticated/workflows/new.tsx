import { createFileRoute, type ErrorComponentProps } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { catalogQuery, catalogTranslationsQuery } from '@/api/catalog'
import { connectionsQuery } from '@/api/connections'
import { PageHeader } from '@/components/ui-kit/page-header'
import { RouteError } from '@/components/ui-kit/route-error'
import { FormSkeleton } from '@/components/ui-kit/skeletons'
import { NewWorkflowBuilder } from '@/features/builder/workflow-builder'
import { currentLanguage } from '@/i18n'

export const Route = createFileRoute('/_authenticated/workflows/new')({
  loader: async ({ context: { queryClient } }) => {
    // The account pickers show a skeleton until the connections arrive.
    void queryClient.prefetchQuery(connectionsQuery())
    await Promise.all([
      queryClient.ensureQueryData(catalogQuery()),
      // Without translations the builder shows ids: not a reason to fail.
      queryClient
        .ensureQueryData(catalogTranslationsQuery(currentLanguage()))
        .catch((error: unknown) => console.warn('Catalog translations unavailable', error)),
    ])
  },
  pendingComponent: NewWorkflowPending,
  errorComponent: NewWorkflowError,
  component: NewWorkflowBuilder,
})

function NewWorkflowPending() {
  const { t } = useTranslation()
  return (
    <>
      <PageHeader title={t('builder.newTitle')} description={t('builder.intro')} />
      <FormSkeleton fields={3} />
    </>
  )
}

function NewWorkflowError({ error }: ErrorComponentProps) {
  const { t } = useTranslation()
  return <RouteError title={t('builder.newTitle')} error={error} />
}
