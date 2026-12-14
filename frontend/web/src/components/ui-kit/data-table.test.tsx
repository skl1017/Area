import { createColumnHelper } from '@tanstack/react-table'
import { render, renderHook, screen, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import { DataTable } from '@/components/ui-kit/data-table'
import { EMPTY_ROWS, useDataTable } from '@/components/ui-kit/use-data-table'
import i18n from '@/i18n'
import { setMobileViewport } from '@/test/viewport'

type Row = { id: string; name: string }

const column = createColumnHelper<Row>()
const COLUMNS = [column.accessor('name', { header: 'Name' })]
const ROWS: Row[] = [
  { id: '1', name: 'First' },
  { id: '2', name: 'Second' },
]

function renderTable({ rows, isLoading = false }: { rows: Row[]; isLoading?: boolean }) {
  const { result } = renderHook(() =>
    useDataTable({ data: rows, columns: COLUMNS, getRowId: (row) => row.id }),
  )
  return render(
    <DataTable
      table={result.current}
      label="Things"
      isLoading={isLoading}
      renderMobileCard={(row) => <p>{row.name} card</p>}
      loadingRows={3}
    />,
  )
}

beforeEach(async () => {
  await i18n.changeLanguage('en')
})

describe('DataTable', () => {
  it('renders the rows under the header', () => {
    renderTable({ rows: ROWS })

    const table = screen.getByRole('table', { name: 'Things' })
    expect(within(table).getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    expect(within(table).getAllByRole('row')).toHaveLength(3)
  })

  it('keeps the header while loading and while empty', () => {
    const loading = renderTable({ rows: EMPTY_ROWS, isLoading: true })
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    loading.unmount()

    renderTable({ rows: EMPTY_ROWS })
    expect(screen.getByRole('columnheader', { name: 'Name' })).toBeInTheDocument()
    expect(screen.getByText('Nothing here yet.')).toBeInTheDocument()
  })

  it('shows one card per row below md', () => {
    setMobileViewport()
    renderTable({ rows: ROWS })

    expect(screen.queryByRole('table')).not.toBeInTheDocument()
    const list = screen.getByRole('list', { name: 'Things' })
    expect(
      within(list)
        .getAllByRole('listitem')
        .map((item) => item.textContent),
    ).toEqual(['First card', 'Second card'])
  })
})
