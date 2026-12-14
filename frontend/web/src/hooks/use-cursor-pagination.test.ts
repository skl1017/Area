import { renderHook } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import { useCursorPagination } from '@/hooks/use-cursor-pagination'
import type { CursorSearch } from '@/lib/search'

function paginate(search: CursorSearch, nextCursor: string | null) {
  const setSearch = vi.fn()
  const { result } = renderHook(() => useCursorPagination({ search, nextCursor, setSearch }))
  return { pagination: result.current, setSearch }
}

describe('useCursorPagination', () => {
  it('starts on the first page, with a next page when the API sends a cursor', () => {
    const { pagination, setSearch } = paginate({}, 'c2')

    expect(pagination).toMatchObject({ hasPrevious: false, hasNext: true })
    pagination.next()
    expect(setSearch).toHaveBeenCalledWith({ cursor: 'c2', back: [''] })
  })

  it('goes back through the stack of cursors, to the first page', () => {
    const second = paginate({ cursor: 'c2', back: [''] }, 'c3')
    second.pagination.previous()
    expect(second.setSearch).toHaveBeenCalledWith({ cursor: undefined, back: undefined })

    const third = paginate({ cursor: 'c3', back: ['', 'c2'] }, null)
    expect(third.pagination).toMatchObject({ hasPrevious: true, hasNext: false })
    third.pagination.previous()
    expect(third.setSearch).toHaveBeenCalledWith({ cursor: 'c2', back: [''] })
  })

  it('does nothing past the last page', () => {
    const { pagination, setSearch } = paginate({ cursor: 'c3', back: [''] }, null)
    pagination.next()
    expect(setSearch).not.toHaveBeenCalled()
  })
})
