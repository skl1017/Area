import { useQuery } from '@tanstack/react-query'
import { createFileRoute, type ErrorComponentProps } from '@tanstack/react-router'
import { useTranslation } from 'react-i18next'
import { isRunFinished, runHistoryQuery } from '@/api/runs'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { RouteError } from '@/components/ui-kit/route-error'
import { DetailSkeleton } from '@/components/ui-kit/skeletons'
import { RunDetail } from '@/features/runs/run-detail'
import { RunDetailHeader } from '@/features/runs/runs-header'
import { useFollowRun } from '@/hooks/use-follow-run'
import { apiErrorMessage } from '@/lib/api-error'

export const Route = createFileRoute('/_authenticated/runs/$runId')({
  loader: ({ context: { queryClient }, params: { runId } }) =>
    queryClient.ensureQueryData(runHistoryQuery(runId)),
  pendingComponent: RunPending,
  errorComponent: RunError,
  component: RunPage,
})

function RunPage() {
  const { t } = useTranslation()
  const { runId } = Route.useParams()
  const run = useQuery(runHistoryQuery(runId))
  const finished = run.data !== undefined && isRunFinished(run.data)
  const followed = useFollowRun(finished ? null : runId)

  return (
    <>
      <RunDetailHeader />
      {followed.error ? <FormAlert message={apiErrorMessage(t, followed.error)} /> : null}
      {run.data && <RunDetail run={run.data} live={finished || followed.live} />}
    </>
  )
}

function RunPending() {
  return (
    <>
      <RunDetailHeader />
      <DetailSkeleton rows={8} />
    </>
  )
}

function RunError({ error }: ErrorComponentProps) {
  const { t } = useTranslation()
  return <RouteError title={t('runs.detail.title')} error={error} />
}
