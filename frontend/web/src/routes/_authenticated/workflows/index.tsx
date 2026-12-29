import type { WorkflowSummary } from '@area/shared/api/types'
import { useQuery } from '@tanstack/react-query'
import { createFileRoute, type ErrorComponentProps } from '@tanstack/react-router'
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { workflowListQuery } from '@/api/workflows'
import { Button } from '@/components/ui/button'
import { DataTable } from '@/components/ui-kit/data-table'
import { FormAlert } from '@/components/ui-kit/form-alert'
import { RouteError } from '@/components/ui-kit/route-error'
import { RunCalendarLegend } from '@/components/ui-kit/run-calendar'
import { TableSkeleton } from '@/components/ui-kit/skeletons'
import { EMPTY_ROWS, useDataTable } from '@/components/ui-kit/use-data-table'
import { createWorkflowColumns, WorkflowMobileCard } from '@/features/workflows/columns'
import { ImportDialog } from '@/features/workflows/import-dialog'
import { NoWorkflow } from '@/features/workflows/workflow-list-parts'
import { type WorkflowDeletion, WorkflowModals } from '@/features/workflows/workflow-modals'
import { WorkflowsHeader } from '@/features/workflows/workflows-header'
import { useCursorPagination } from '@/hooks/use-cursor-pagination'
import { useNodeLabelsErrorLog } from '@/hooks/use-node-labels'
import { currentLanguage } from '@/i18n'
import { apiErrorMessage } from '@/lib/api-error'
import { type CursorSearch, validateCursorSearch } from '@/lib/search'

const PAGE_SIZE = 10

function pageQuery(cursor: string | undefined) {
  return workflowListQuery({ limit: PAGE_SIZE, cursor })
}

function getRowId(workflow: WorkflowSummary): string {
  return workflow.id
}

export const Route = createFileRoute('/_authenticated/workflows/')({
  validateSearch: validateCursorSearch,
  loaderDeps: ({ search }) => ({ cursor: search.cursor }),
  loader: async ({ context: { queryClient }, deps, cause }) => {
    // On a page change, awaiting here would end on the pending skeleton: the
    // component's query loads it while the previous page stays, dimmed.
    if (cause === 'stay') return
    await queryClient.ensureQueryData(pageQuery(deps.cursor))
  },
  pendingComponent: WorkflowsPending,
  errorComponent: WorkflowsError,
  component: WorkflowsPage,
})

function WorkflowsPage() {
  const { t } = useTranslation()
  const language = currentLanguage()
  const search = Route.useSearch()
  const navigate = Route.useNavigate()
  const list = useQuery(pageQuery(search.cursor))
  useNodeLabelsErrorLog()

  const [deletion, setDeletion] = useState<WorkflowDeletion>({ open: false })
  const askDelete = useCallback(
    (workflow: WorkflowSummary) => setDeletion({ workflow, open: true }),
    [],
  )
  const closeDelete = useCallback(() => setDeletion((current) => ({ ...current, open: false })), [])
  const [importing, setImporting] = useState(false)
  const openImport = useCallback(() => setImporting(true), [])
  const closeImport = useCallback(() => setImporting(false), [])
  const headingRef = useRef<HTMLHeadingElement>(null)
  const focusHeading = useCallback(() => headingRef.current?.focus(), [])

  const setSearch = useCallback((next: CursorSearch) => void navigate({ search: next }), [navigate])
  const pagination = useCursorPagination({ search, nextCursor: list.data?.nextCursor, setSearch })

  const columns = useMemo(
    () => createWorkflowColumns({ t, language, onDelete: askDelete }),
    [t, language, askDelete],
  )
  const table = useDataTable({ data: list.data?.items ?? EMPTY_ROWS, columns, getRowId })

  return (
    <>
      <WorkflowsHeader ref={headingRef} workflows={list.data?.items} onImport={openImport} />
      {list.isError && (
        <div className="flex flex-col items-start gap-4">
          <FormAlert message={apiErrorMessage(t, list.error)} />
          <Button variant="outline" onClick={() => void list.refetch()}>
            {t('actions.retry')}
          </Button>
        </div>
      )}
      {/* Without data, an empty table would claim there is no workflow. */}
      {(!list.isError || list.data) && (
        <DataTable
          table={table}
          label={t('workflows.title')}
          isLoading={list.isPending}
          isPlaceholderData={list.isPlaceholderData}
          loadingRows={PAGE_SIZE}
          pagination={pagination}
          // A later page left empty by deletions is not "no workflow".
          empty={pagination.hasPrevious ? undefined : <NoWorkflow />}
          renderMobileCard={(workflow) => (
            <WorkflowMobileCard
              workflow={workflow}
              language={language}
              onDelete={askDelete}
              t={t}
            />
          )}
        />
      )}
      {list.data && list.data.items.length > 0 && <RunCalendarLegend />}
      <WorkflowModals deletion={deletion} onClose={closeDelete} focusAfterDelete={focusHeading} />
      <ImportDialog open={importing} onClose={closeImport} />
    </>
  )
}

function WorkflowsPending() {
  return (
    <>
      <WorkflowsHeader />
      <TableSkeleton rows={PAGE_SIZE} cols={6} />
    </>
  )
}

function WorkflowsError({ error }: ErrorComponentProps) {
  const { t } = useTranslation()
  return <RouteError title={t('workflows.title')} error={error} />
}
