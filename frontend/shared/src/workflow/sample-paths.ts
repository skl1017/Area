// Lists referencable paths inside a webhook sample body. Matches the strict
// template parser: identifier segments only, no descent into arrays.
import { isIdentifier } from './template'

export type SamplePath = {
  /** Dot path from the body root, e.g. `issue.title`. */
  path: string
  /** Short preview for the picker; not for execution. */
  preview: string
}

export type SamplePathsOptions = {
  maxDepth?: number
  maxPaths?: number
}

const DEFAULT_MAX_DEPTH = 8
const DEFAULT_MAX_PATHS = 64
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
  const out: SamplePath[] = []

  function walk(value: unknown, prefix: string, depth: number) {
    if (out.length >= maxPaths) return
    if (!isPlainObject(value)) return
    for (const key of Object.keys(value)) {
      if (out.length >= maxPaths) return
      if (!isIdentifier(key)) continue
      const segment = prefix === '' ? key : `${prefix}.${key}`
      const child = value[key]
      out.push({ path: segment, preview: previewOf(child) })
      if (depth < maxDepth && isPlainObject(child)) walk(child, segment, depth + 1)
    }
  }

  walk(body, '', 1)
  return out
}
