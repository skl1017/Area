import { ChevronLeftIcon, ChevronRightIcon } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { Button } from '@/components/ui/button'
import type { CursorPagination } from '@/hooks/use-cursor-pagination'

type DataTablePaginationProps = {
  pagination: CursorPagination
  // The next page is loading: keep the buttons from stacking requests.
  disabled?: boolean
}

// Previous / next only: the list endpoints page with an opaque cursor and send
// no total, so there is no page count nor `from–to of total` line.
export function DataTablePagination({ pagination, disabled = false }: DataTablePaginationProps) {
  const { t } = useTranslation()
  if (!pagination.hasPrevious && !pagination.hasNext) return null

  return (
    <nav aria-label={t('pagination.label')} className="flex justify-end gap-2">
      <Button
        variant="outline"
        disabled={disabled || !pagination.hasPrevious}
        onClick={pagination.previous}
      >
        <ChevronLeftIcon data-icon="inline-start" aria-hidden="true" />
        {t('pagination.previous')}
      </Button>
      <Button
        variant="outline"
        disabled={disabled || !pagination.hasNext}
        onClick={pagination.next}
      >
        {t('pagination.next')}
        <ChevronRightIcon data-icon="inline-end" aria-hidden="true" />
      </Button>
    </nav>
  )
}
