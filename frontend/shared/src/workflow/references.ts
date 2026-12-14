// What a node may reference with {{ nodeId.key }}: the outputs of its
// ancestors, read from the catalog, as workflow-service checks them on save.
import type { CatalogNode, Config, FieldType } from '../api/types'
import { type CatalogIndex, type Draft, findNode } from './draft'
import { ancestorsOf } from './graph'
import { formatReference, isIdentifier, type TemplateScope } from './template'

export type PublishedKey = {
  key: string
  // null for the keys of a `dynamicOutputs` node: the catalog has no type.
  type: FieldType | null
  labelKey: string | null
}

// Output types whose value is a JSON object: a path below them resolves.
const OBJECT_TYPES: readonly FieldType[] = ['object', 'file']

// The keys an instance publishes. A `dynamicOutputs` node publishes the
// strings of its `outputKeys` input, in this instance's config.
export function publishedKeys(node: CatalogNode, config: Config): PublishedKey[] {
  if (!node.dynamicOutputs) {
    return node.outputs.map(({ key, type, labelKey }) => ({ key, type, labelKey }))
  }
  const keyInput = node.inputs.find((input) => input.outputKeys)
  const keys = keyInput ? config[keyInput.key] : undefined
  if (!Array.isArray(keys)) return []
  return keys
    .filter((key): key is string => typeof key === 'string' && isIdentifier(key))
    .map((key) => ({ key, type: null, labelKey: null }))
}

type NodeContext = { catalog: CatalogIndex; nodeId: string }

// Ancestors of a node and what each publishes, for validateTemplate.
export function templateScope(draft: Draft, { catalog, nodeId }: NodeContext): TemplateScope {
  const ancestors = ancestorsOf(draft.edges, nodeId)
  const declared = new Map<string, string[]>()
  const objects = new Map<string, string[]>()
  for (const id of ancestors) {
    const instance = findNode(draft, id)
    const node = instance ? catalog.get(instance.type)?.node : undefined
    if (!instance || !node) continue
    const keys = publishedKeys(node, instance.config)
    declared.set(
      id,
      keys.map((key) => key.key),
    )
    objects.set(
      id,
      keys.filter((key) => key.type && OBJECT_TYPES.includes(key.type)).map((key) => key.key),
    )
  }
  return { ancestors: new Set(ancestors), declared, objects }
}

export type AllowedReference = PublishedKey & {
  nodeId: string
  // Text to insert in a templatable input: `{{ nodeId.key }}`.
  template: string
  // Type `object` or `file`: `{{ nodeId.key.sub.path }}` is accepted too.
  acceptsPath: boolean
}

// Every reference a node may use, nearest ancestor first, for a picker.
export function allowedReferences(draft: Draft, context: NodeContext): AllowedReference[] {
  return ancestorsOf(draft.edges, context.nodeId).flatMap((id) => {
    const instance = findNode(draft, id)
    const node = instance ? context.catalog.get(instance.type)?.node : undefined
    if (!instance || !node) return []
    return publishedKeys(node, instance.config).map((key) => ({
      ...key,
      nodeId: id,
      template: formatReference(id, key.key),
      acceptsPath: key.type !== null && OBJECT_TYPES.includes(key.type),
    }))
  })
}
