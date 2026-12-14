import { flexRender, type Table as TanstackTable } from '@tanstack/react-table'
import { cn } from 'cn'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Empty, EmptyHeader, EmptyTitle } from '@/components/ui/empty'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { DataTablePagination } from '@/components/ui-kit/data-table-pagination'
import { CardListSkeleton, TableRowsSkeleton } from '@/components/ui-kit/skeletons'
import type { CursorPagination } from '@/hooks/use-cursor-pagination'
import { useIsDesktop } from '@/hooks/use-media-query'

type DataTableProps<TData> = {
  // From useDataTable.
  table: TanstackTable<TData>
  // Accessible name of the table (usually the page title).
  label: string
  // First load: skeleton rows under the real header.
  isLoading: boolean
  // A page change is loading: the previous page stays, dimmed.
  isPlaceholderData?: boolean
  // The row as a card, below `md` (from features/<resource>/columns.tsx).
  renderMobileCard: (row: TData) => ReactNode
  // Content of the empty state; defaults to a generic title.
  empty?: ReactNode
  pagination?: CursorPagination
  // Skeleton rows while loading: the page size.
  loadingRows?: number
}

// Every list of the app. The header renders in every state; loading and empty
// states go in the body (.claude/rules/tables.md).
export function DataTable<TData>({
  table,
  label,
  isLoading,
  isPlaceholderData = false,
  renderMobileCard,
  empty,
  pagination,
  loadingRows = 10,
}: DataTableProps<TData>) {
  const { t } = useTranslation()
  const desktop = useIsDesktop()
  const rows = table.getRowModel().rows
  const columnCount = table.getVisibleLeafColumns().length
  const emptyState = (
    <Empty>
      {empty ?? (
        <EmptyHeader>
          <EmptyTitle>{t('dataTable.empty')}</EmptyTitle>
        </EmptyHeader>
      )}
    </Empty>
  )

  return (
    <div
      className={cn('flex flex-col gap-4 transition-opacity', isPlaceholderData && 'opacity-60')}
      aria-busy={isLoading || isPlaceholderData}
    >
      {desktop ? (
        <Table aria-label={label}>
          <TableHeader>
            {table.getHeaderGroups().map((headerGroup) => (
              <TableRow key={headerGroup.id}>
                {headerGroup.headers.map((header) => (
                  <TableHead key={header.id} colSpan={header.colSpan}>
                    {header.isPlaceholder
                      ? null
                      : flexRender(header.column.columnDef.header, header.getContext())}
                  </TableHead>
                ))}
              </TableRow>
            ))}
          </TableHeader>
          <TableBody>
            {isLoading ? (
              <TableRowsSkeleton rows={loadingRows} cols={columnCount} />
            ) : rows.length === 0 ? (
              <TableRow>
                <TableCell colSpan={columnCount}>{emptyState}</TableCell>
              </TableRow>
            ) : (
              rows.map((row) => (
                <TableRow key={row.id}>
                  {row.getVisibleCells().map((cell) => (
                    <TableCell key={cell.id}>
                      {flexRender(cell.column.columnDef.cell, cell.getContext())}
                    </TableCell>
                  ))}
                </TableRow>
              ))
            )}
          </TableBody>
        </Table>
      ) : isLoading ? (
        <CardListSkeleton rows={loadingRows} />
      ) : rows.length === 0 ? (
        emptyState
      ) : (
        <ul aria-label={label} className="flex flex-col gap-3">
          {rows.map((row) => (
            <li key={row.id}>{renderMobileCard(row.original)}</li>
          ))}
        </ul>
      )}
      {pagination && <DataTablePagination pagination={pagination} disabled={isPlaceholderData} />}
    </div>
  )
}
