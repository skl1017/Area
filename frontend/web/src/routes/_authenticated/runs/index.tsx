import type { RunSummary } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, type ErrorComponentProps } from '@tanstack/react-router'
import { useCallback, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { runListQuery } from '@/api/runs'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/ui-kit/data-table'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { RouteError } from '@/components/ui-kit/route-error'
import { TableSkeleton } from '@/components/ui-kit/skeletons'
import { EMPTY_ROWS, useDataTable } from '@/components/ui-kit/use-data-table'
import { createRunColumns, RunMobileCard } from '@/features/runs/columns'
import { WorkflowRunsHeader } from '@/features/runs/run-cells'
import { NoRun, RunsHeader } from '@/features/runs/runs-header'
import { RunsOverview } from '@/features/runs/runs-overview'
import { useCursorPagination } from '@/hooks/use-cursor-pagination'
import { useNodeLabelsErrorLog } from '@/hooks/use-node-labels'
import { currentLanguage } from '@/i18n'
import { apiErrorMessage } from '@/lib/api-error'
import { type CursorSearch, type RunsSearch, validateRunsSearch } from '@/lib/search'

const PAGE_SIZE = 20

function pageQuery({ workflowId, cursor }: RunsSearch) {
  return runListQuery({ workflowId, limit: PAGE_SIZE, cursor })
}

function getRowId(run: RunSummary): string {
  return run.id
}

export const Route = createFileRoute('/_authenticated/runs/')({
  validateSearch: validateRunsSearch,
  loaderDeps: ({ search }) => ({ workflowId: search.workflowId, cursor: search.cursor }),
  loader: async ({ context: { queryClient }, deps, cause }) => {
    if (cause === 'stay') return
    await queryClient.ensureQueryData(pageQuery(deps))
  },
  pendingComponent: RunsPending,
  errorComponent: RunsError,
  component: RunsPage,
})

function RunsPage() {
  const { t } = useTranslation()
  const language = currentLanguage()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const list = useQuery(pageQuery(search))
  useNodeLabelsErrorLog()

  const { workflowId } = search
  const setSearch = useCallback(
    (next: CursorSearch) => void navigate({ search: { ...next, workflowId } }),
    [navigate, workflowId],
  )
  const pagination = useCursorPagination({ search, nextCursor: list.data?.nextCursor, setSearch })

  const columns = useMemo(() => createRunColumns({ t, language }), [t, language])
  const table = useDataTable({ data: list.data?.items ?? EMPTY_ROWS, columns, getRowId })

  return (
    <>
      {workflowId ? <WorkflowRunsHeader workflowId={workflowId} /> : <RunsHeader />}
      <RunsOverview workflowId={workflowId} />
      {list.isError && (
        <div className="flex flex-col items-start gap-4">
          <FormAlert message={apiErrorMessage(t, list.error)} />
          <Button variant="outline" onClick={() => void list.refetch()}>
            {t('actions.retry')}
          </Button>
        </div>
      )}
      {(!list.isError || list.data) && (
        <DataTable
          table={table}
          label={t('runs.title')}
          isLoading={list.isPending}
          isPlaceholderData={list.isPlaceholderData}
          loadingRows={PAGE_SIZE}
          pagination={pagination}
          empty={pagination.hasPrevious ? undefined : <NoRun />}
          renderMobileCard={(run) => <RunMobileCard run={run} language={language} />}
        />
      )}
    </>
  )
}

function RunsPending() {
  return (
    <>
      <RunsHeader />
      <TableSkeleton rows={PAGE_SIZE} cols={5} />
    </>
  )
}

function RunsError({ error }: ErrorComponentProps) {
  const { t } = useTranslation()
  return <RouteError title={t('runs.title')} error={error} />
}
