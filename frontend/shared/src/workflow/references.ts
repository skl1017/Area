// What a node may reference with {{ nodeId.key }}: the outputs of its
// ancestors, read from the catalog, as workflow-service checks them on save.
import type { CatalogNode, Config, FieldType } from '../api/types'
import { type CatalogIndex, type Draft, findNode } from './draft'
import { ancestorsOf } from './graph'
import { type SamplePathsOptions, samplePaths } from './sample-paths'
import { formatReference, isIdentifier, type TemplateScope } from './template'

export const WEBHOOK_RECEIVED = 'webhook.received'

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

export type WebhookBodySource = {
  nodeId: string
  bodyKey: string
  webhookId: string
}

// Steps whose body output can be filled from stored webhook samples.
export function webhookBodySources(draft: Draft, context: NodeContext): WebhookBodySource[] {
  return ancestorsOf(draft.edges, context.nodeId).flatMap((id) => {
    const instance = findNode(draft, id)
    const entry = instance ? context.catalog.get(instance.type) : undefined
    if (!instance || !entry || entry.node.type !== WEBHOOK_RECEIVED) return []
    const bodyKey = entry.node.outputs.find((output) => output.type === 'object')?.key
    if (!bodyKey) return []
    const webhookId = instance.config.webhookId
    if (typeof webhookId !== 'string' || webhookId === '') return []
    return [{ nodeId: id, bodyKey, webhookId }]
  })
}

export type WebhookSamplePayload = { event: string; body: unknown }

export type SampleReference = {
  nodeId: string
  event: string
  path: string
  template: string
  preview: string
}

export function sampleReferences(
  sources: readonly Pick<WebhookBodySource, 'nodeId' | 'bodyKey'>[],
  samples: readonly WebhookSamplePayload[],
  options?: SamplePathsOptions,
): SampleReference[] {
  const seen = new Set<string>()
  const out: SampleReference[] = []
  for (const sample of samples) {
    for (const source of sources) {
      for (const { path, preview } of samplePaths(sample.body, options)) {
        const fullPath = `${source.bodyKey}.${path}`
        const template = formatReference(source.nodeId, fullPath)
        const dedupe = `${sample.event}\0${template}`
        if (seen.has(dedupe)) continue
        seen.add(dedupe)
        out.push({
          nodeId: source.nodeId,
          event: sample.event,
          path: fullPath,
          template,
          preview,
        })
      }
    }
  }
  return out
}
