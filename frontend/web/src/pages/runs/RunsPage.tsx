import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { Link, useSearchParams } from 'react-router'
import { errorKey } from '../../api/problem'
import {
  RUN_STATUSES,
  type RunFilters,
  type RunStatus,
  useRuns,
  useWorkflowNames,
} from '../../api/runs'
import { Button } from '../../components/Button'
import { StatusLabel } from './StatusLabel'
import { useFormat } from './format'

function isRunStatus(value: string | null): value is RunStatus {
  return (RUN_STATUSES as readonly (string | null)[]).includes(value)
}

// History of the user's runs. Filters live in the URL (`?status=`,
// `?workflowId=`) so that other pages can link to a filtered list.
export function RunsPage() {
  const { t } = useTranslation()
  const format = useFormat()
  const statusId = useId()
  const [params, setParams] = useSearchParams()

  const status = params.get('status')
  const filters: RunFilters = {
    ...(isRunStatus(status) && { status }),
    ...(params.get('workflowId') && { workflowId: params.get('workflowId') as string }),
  }
  const runs = useRuns(filters)
  const workflowName = useWorkflowNames()

  function filterStatus(value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set('status', value)
    else next.delete('status')
    setParams(next)
  }

  return (
    <section className="flex flex-col gap-4" aria-labelledby="runs-title">
      <h1 id="runs-title" className="text-3xl font-bold">
        {t('runs.title')}
      </h1>

      <div className="flex flex-wrap items-center gap-2">
        <label htmlFor={statusId}>{t('runs.filters.status')}</label>
        <select
          id={statusId}
          className="rounded border border-border bg-surface px-2 py-1"
          value={filters.status ?? ''}
          onChange={(event) => filterStatus(event.target.value)}
        >
          <option value="">{t('runs.filters.all')}</option>
          {RUN_STATUSES.map((value) => (
            <option key={value} value={value}>
              {t(`runs.status.${value}`)}
            </option>
          ))}
        </select>
        {filters.workflowId && (
          <Link to="/runs" className="underline">
            {t('runs.filters.allWorkflows')}
          </Link>
        )}
      </div>

      {runs.isPending ? (
        <p role="status">{t('runs.loading')}</p>
      ) : runs.isError ? (
        <p role="alert" className="text-danger">
          {t(errorKey(runs.error))}
        </p>
      ) : runs.runs.length === 0 ? (
        <p>{t('runs.empty')}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-left">
              <caption className="sr-only">{t('runs.caption')}</caption>
              <thead>
                <tr className="border-b border-border">
                  <th scope="col" className="p-2">
                    {t('runs.columns.date')}
                  </th>
                  <th scope="col" className="p-2">
                    {t('runs.columns.workflow')}
                  </th>
                  <th scope="col" className="p-2">
                    {t('runs.columns.mode')}
                  </th>
                  <th scope="col" className="p-2">
                    {t('runs.columns.status')}
                  </th>
                  <th scope="col" className="p-2">
                    {t('runs.columns.duration')}
                  </th>
                </tr>
              </thead>
              <tbody>
                {runs.runs.map((run) => (
                  <tr key={run.id} className="border-b border-border">
                    <td className="p-2">
                      <Link to={`/runs/${run.id}`} className="underline">
                        {format.date(run.createdAt)}
                      </Link>
                    </td>
                    <td className="p-2">
                      {t('runs.workflowVersion', {
                        name: workflowName(run.workflowId),
                        version: run.workflowVersion,
                      })}
                    </td>
                    <td className="p-2">{t(`runs.mode.${run.mode}`)}</td>
                    <td className="p-2">
                      <StatusLabel status={run.status} />
                    </td>
                    <td className="p-2">{format.duration(run.durationMs)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {runs.hasNextPage && (
            <Button
              className="self-start"
              disabled={runs.isFetchingNextPage}
              onClick={() => void runs.fetchNextPage()}
            >
              {runs.isFetchingNextPage ? t('runs.loadingMore') : t('runs.loadMore')}
            </Button>
          )}
        </>
      )}
    </section>
  )
}
