// The only loading vocabulary of the app (.claude/rules/loading-states.md).
// Each skeleton mirrors the geometry of what it replaces; widths vary so a
// block never reads as one grey slab. Add a new shape here, never inline.
import { cn } from 'cn'
import type { ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { Skeleton } from '@/components/ui/skeleton'
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table'
import { useIsDesktop } from '@/hooks/use-media-query'

const WIDTHS = ['w-3/4', 'w-1/2', 'w-2/3', 'w-5/6', 'w-2/5', 'w-3/5'] as const

function width(index: number): string {
  return WIDTHS[index % WIDTHS.length] ?? 'w-1/2'
}

function indexes(count: number): number[] {
  return Array.from({ length: count }, (_, index) => index)
}

// Announces the wait to screen readers; the shapes themselves are hidden.
function LoadingRegion({ className, children }: { className?: string; children: ReactNode }) {
  const { t } = useTranslation()
  return (
    <div role="status" aria-busy="true" className={className}>
      <span className="sr-only">{t('app.loading')}</span>
      <div aria-hidden="true" className="contents">
        {children}
      </div>
    </div>
  )
}

type TableShape = { rows: number; cols: number }

// The rows of a table body, for `DataTable` while its query loads: the real
// header stays on screen above them.
export function TableRowsSkeleton({ rows, cols }: TableShape) {
  return indexes(rows).map((row) => (
    <TableRow key={row} aria-hidden="true">
      {indexes(cols).map((col) => (
        <TableCell key={col}>
          <Skeleton className={cn('h-4', width(row + col))} />
        </TableCell>
      ))}
    </TableRow>
  ))
}

// A whole list before any table exists (route `pendingComponent`): a table
// from `md`, a card list below, like `DataTable`.
export function TableSkeleton({ rows, cols }: TableShape) {
  const desktop = useIsDesktop()
  if (!desktop) return <CardListSkeleton rows={rows} />
  return (
    <LoadingRegion className="overflow-hidden rounded-2xl bg-card shadow-sheet">
      <Table>
        <TableHeader>
          <TableRow>
            {indexes(cols).map((col) => (
              <TableHead key={col}>
                <Skeleton className={cn('h-4', width(col + 2))} />
              </TableHead>
            ))}
          </TableRow>
        </TableHeader>
        <TableBody>
          <TableRowsSkeleton rows={rows} cols={cols} />
        </TableBody>
      </Table>
    </LoadingRegion>
  )
}

function CardSkeleton({ index }: { index: number }) {
  return (
    <Card>
      <CardHeader>
        <Skeleton className={cn('h-5', width(index))} />
      </CardHeader>
      <CardContent className="flex flex-col gap-2">
        <Skeleton className={cn('h-4', width(index + 1))} />
        <Skeleton className={cn('h-4', width(index + 3))} />
      </CardContent>
    </Card>
  )
}

// The mobile form of a table: one card per row.
export function CardListSkeleton({ rows }: { rows: number }) {
  return (
    <LoadingRegion className="flex flex-col gap-3">
      {indexes(rows).map((row) => (
        <CardSkeleton key={row} index={row} />
      ))}
    </LoadingRegion>
  )
}

export function CardGridSkeleton({ cards }: { cards: number }) {
  return (
    <LoadingRegion className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
      {indexes(cards).map((card) => (
        <CardSkeleton key={card} index={card} />
      ))}
    </LoadingRegion>
  )
}

// The vitrine logo strip: a row of icon + name placeholders.
export function ServiceMarqueeSkeleton({ items }: { items: number }) {
  return (
    <LoadingRegion className="flex gap-10 overflow-hidden py-2">
      {indexes(items).map((item) => (
        <div key={item} className="flex shrink-0 items-center gap-2">
          <Skeleton className="size-10 rounded-xl" />
          <Skeleton className={cn('h-4', width(item))} />
        </div>
      ))}
    </LoadingRegion>
  )
}

// Label + control per field, then the submit button.
export function FormSkeleton({ fields }: { fields: number }) {
  return (
    <LoadingRegion className="flex flex-col gap-5">
      {indexes(fields).map((field) => (
        <div key={field} className="flex flex-col gap-2">
          <Skeleton className={cn('h-4', width(field))} />
          <Skeleton className="h-8 w-full" />
        </div>
      ))}
      <Skeleton className="h-8 w-28" />
    </LoadingRegion>
  )
}

// Label / value rows of a detail view.
export function DetailSkeleton({ rows }: { rows: number }) {
  return (
    <LoadingRegion className="flex flex-col gap-4">
      {indexes(rows).map((row) => (
        <div key={row} className="grid grid-cols-3 gap-4">
          <Skeleton className="h-4 w-2/3" />
          <Skeleton className={cn('col-span-2 h-4', width(row))} />
        </div>
      ))}
    </LoadingRegion>
  )
}

export function TextSkeleton({ lines }: { lines: number }) {
  return (
    <LoadingRegion className="flex flex-col gap-2">
      {indexes(lines).map((line) => (
        <Skeleton key={line} className={cn('h-4', width(line))} />
      ))}
    </LoadingRegion>
  )
}

// A select / combobox trigger whose options are loading.
export function TriggerSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="h-8 w-full" />
    </LoadingRegion>
  )
}

// The builder's graph while React Flow loads: its heading, its hint, then the
// canvas box of the same height with one node per step down the middle.
export function CanvasSkeleton({ nodes }: { nodes: number }) {
  return (
    <LoadingRegion className="flex flex-col gap-2">
      <Skeleton className="h-7 w-32" />
      <Skeleton className="h-4 w-3/4" />
      <div className="flex h-[36rem] flex-col items-center gap-12 overflow-hidden rounded-2xl bg-secondary p-8">
        {indexes(Math.max(nodes, 1)).map((node) => (
          <div key={node} className="flex w-64 flex-col gap-2 rounded-2xl bg-card p-3">
            <Skeleton className={cn('h-4', width(node))} />
            <Skeleton className={cn('h-3', width(node + 2))} />
          </div>
        ))}
      </div>
    </LoadingRegion>
  )
}

// A dot calendar whose runs are loading: the same columns, every dot small.
export function CalendarSkeleton({ days }: { days: number }) {
  return (
    <LoadingRegion className="grid h-7 grid-flow-col auto-cols-fr items-center">
      {indexes(days).map((day) => (
        <span key={day} className="grid place-items-center">
          <Skeleton className="size-2 rounded-full" />
        </span>
      ))}
    </LoadingRegion>
  )
}

export function AvatarSkeleton() {
  return (
    <LoadingRegion>
      <Skeleton className="size-8 rounded-full" />
    </LoadingRegion>
  )
}
