import { useCallback, useMemo } from 'react'
import type { CursorSearch } from '@/lib/search'

export type CursorPagination = {
  hasPrevious: boolean
  hasNext: boolean
  previous: () => void
  next: () => void
}

type Options = {
  // The route's validated search (lib/search.ts cursorSearchSchema).
  search: CursorSearch
  // `nextCursor` of the current page, null on the last one.
  nextCursor: string | null | undefined
  // Writes the cursor params to the URL; must be stable (useCallback).
  setSearch: (search: CursorSearch) => void
}

// Previous / next over an API that pages with an opaque cursor and no total
// (GET /workflows). The URL is the source of truth: `cursor` is the current
// page, `back` the stack of cursors before it, so reload and the back button
// keep working.
export function useCursorPagination({ search, nextCursor, setSearch }: Options): CursorPagination {
  const back = search.back ?? []

  const next = useCallback(() => {
    if (!nextCursor) return
    setSearch({ cursor: nextCursor, back: [...(search.back ?? []), search.cursor ?? ''] })
  }, [nextCursor, search.back, search.cursor, setSearch])

  const previous = useCallback(() => {
    const stack = search.back ?? []
    const previousCursor = stack.at(-1)
    if (previousCursor === undefined) return
    const rest = stack.slice(0, -1)
    setSearch({
      cursor: previousCursor === '' ? undefined : previousCursor,
      back: rest.length > 0 ? rest : undefined,
    })
  }, [search.back, setSearch])

  return useMemo(
    () => ({ hasPrevious: back.length > 0, hasNext: Boolean(nextCursor), previous, next }),
    [back.length, nextCursor, previous, next],
  )
}
