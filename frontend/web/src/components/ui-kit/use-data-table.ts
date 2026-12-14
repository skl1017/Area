import {
  getCoreRowModel,
  type TableOptions,
  type Table as TanstackTable,
  useReactTable,
} from '@tanstack/react-table'

// The `data` of a table whose query has no result yet. Module-level, so its
// identity never changes: an inline `[]` would rebuild the table every render.
export const EMPTY_ROWS: never[] = []

type UseDataTableOptions<TData> = {
  // `query.data?.items ?? EMPTY_ROWS`.
  data: TData[]
  // From a memoized `create<Resource>Columns(...)` call.
  columns: TableOptions<TData>['columns']
  // A stable row key, usually the record id.
  getRowId: (row: TData) => string
}

// The table instance behind `DataTable`. The server pages (and, where the API
// allows it, sorts and filters): the table never does it on the client, so
// there is no row model but the core one (.claude/rules/tables.md). No list
// endpoint accepts a sort param yet, hence sorting is off for every column.
export function useDataTable<TData>({
  data,
  columns,
  getRowId,
}: UseDataTableOptions<TData>): TanstackTable<TData> {
  return useReactTable({
    data,
    columns,
    getRowId,
    getCoreRowModel: getCoreRowModel(),
    manualPagination: true,
    manualSorting: true,
    manualFiltering: true,
    enableSorting: false,
  })
}
