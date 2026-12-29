// Lists referencable paths inside a webhook sample body. Matches the strict
// template parser: identifier keys and bracket indices, no filters.
import { isIdentifier } from './template'

export type SamplePath = {
  /** Path from the body root, e.g. `issue.title` or `fields[0].value`. */
  path: string
  /** Short preview for the picker; not for execution. */
  preview: string
}

export type SamplePathsOptions = {
  maxDepth?: number
  maxPaths?: number
  /** Max array elements to expand per array (default 10). */
  maxItems?: number
}

const DEFAULT_MAX_DEPTH = 8
const DEFAULT_MAX_PATHS = 200
const DEFAULT_MAX_ITEMS = 10
const PREVIEW_MAX = 48

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function previewOf(value: unknown): string {
  if (value === null) return 'null'
  if (typeof value === 'string') {
    return value.length <= PREVIEW_MAX ? value : `${value.slice(0, PREVIEW_MAX - 1)}…`
  }
  if (typeof value === 'number' || typeof value === 'boolean') return String(value)
  if (Array.isArray(value)) return `[${value.length}]`
  if (isPlainObject(value)) return '{…}'
  return ''
}

/**
 * Walks a JSON object and returns paths safe to use after an `object` output key
 * (e.g. `body.issue.title` → pass `issue.title` here).
 */
export function samplePaths(body: unknown, options: SamplePathsOptions = {}): SamplePath[] {
  const maxDepth = options.maxDepth ?? DEFAULT_MAX_DEPTH
  const maxPaths = options.maxPaths ?? DEFAULT_MAX_PATHS
  const maxItems = options.maxItems ?? DEFAULT_MAX_ITEMS
  const out: SamplePath[] = []

  function push(segment: string, child: unknown) {
    if (out.length >= maxPaths) return
    out.push({ path: segment, preview: previewOf(child) })
  }

  function walkObject(value: Record<string, unknown>, prefix: string, depth: number) {
    if (out.length >= maxPaths) return
    for (const key of Object.keys(value)) {
      if (out.length >= maxPaths) return
      if (!isIdentifier(key)) continue
      const segment = prefix === '' ? key : `${prefix}.${key}`
      const child = value[key]
      push(segment, child)
      descend(child, segment, depth)
    }
  }

  function walkArray(value: unknown[], prefix: string, depth: number) {
    if (out.length >= maxPaths || depth >= maxDepth) return
    const limit = Math.min(value.length, maxItems)
    for (let i = 0; i < limit; i++) {
      if (out.length >= maxPaths) return
      const segment = `${prefix}[${i}]`
      const child = value[i]
      push(segment, child)
      descend(child, segment, depth + 1)
    }
  }

  function descend(value: unknown, segment: string, depth: number) {
    if (depth >= maxDepth || out.length >= maxPaths) return
    if (isPlainObject(value)) walkObject(value, segment, depth + 1)
    else if (Array.isArray(value)) walkArray(value, segment, depth)
  }

  if (isPlainObject(body)) walkObject(body, '', 1)
  return out
}
