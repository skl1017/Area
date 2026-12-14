// Validators for `validateSearch`. They run in the eager part of every route,
// so they are plain functions rather than zod schemas: zod stays in the
// lazily loaded form chunks. TanStack Router parses search params JSON-first
// (`?token=123` arrives as a number), and an invalid value is dropped rather
// than failing the route.

export type SearchParams = Record<string, unknown>

// An opaque string param.
export function optionalString(value: unknown): string | undefined {
  if (typeof value === 'string') return value
  if (typeof value === 'number') return String(value)
  return undefined
}

export function optionalStringArray(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined
  return value.every((item): item is string => typeof item === 'string') ? value : undefined
}

// Cursor pagination (hooks/use-cursor-pagination.ts): `cursor` is the current
// page, `back` the cursors of the pages before it ('' for the first page).
export type CursorSearch = { cursor?: string; back?: string[] }

export function validateCursorSearch(search: SearchParams): CursorSearch {
  return { cursor: optionalString(search.cursor), back: optionalStringArray(search.back) }
}

export type RunsSearch = CursorSearch & { workflowId?: string }

export function validateRunsSearch(search: SearchParams): RunsSearch {
  return { ...validateCursorSearch(search), workflowId: optionalString(search.workflowId) }
}
