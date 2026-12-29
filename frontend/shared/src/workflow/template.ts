// The {{ nodeId.key }} references of templatable inputs. A port of
// TemplateReference (workflow-service) and of template.Validate (Worker):
// only `node.key(.key|[index])*` is accepted between {{ and }}, and nothing is ever
// evaluated. "{{" is reserved in templatable inputs: it has no escape.
// All three replay backend/shared-node/template/testdata/cases.json.

const IDENT = '[A-Za-z_][A-Za-z0-9_]*'
const INDEX = '(?:0|[1-9][0-9]*)'
const PATH_TAIL = `(?:\\.${IDENT}|\\[${INDEX}\\])`
// Spelled out as in Go and Ruby: \s would also match Unicode spaces.
const SPACE = '[ \\t\\r\\n]*'
const REFERENCE = new RegExp(`^${SPACE}(${IDENT})\\.(${IDENT}${PATH_TAIL}*)${SPACE}$`)
const KEY = new RegExp(`^${IDENT}$`)
// The start of a reference, whether or not the rest of the template parses.
const REFERENCE_HEAD = new RegExp(`\\{\\{${SPACE}(${IDENT})\\.`, 'g')

export type TemplateReference = { nodeId: string; path: string }

export type TemplatePart = { text: string } | { reference: TemplateReference }

// Codes of the 422 `WORKFLOW_INVALID` errors that templates produce.
export type TemplateErrorCode = 'TEMPLATE_SYNTAX' | 'TEMPLATE_NOT_ANCESTOR' | 'TEMPLATE_UNKNOWN_KEY'

export type TemplateError = { code: TemplateErrorCode; detail: string }

export type ParsedTemplate =
  { ok: true; parts: TemplatePart[] } | { ok: false; error: TemplateError }

// What a template may reference from a node: the ids of its ancestors, the
// keys each of them publishes, and among those the keys of type `object` or
// `file`, below which any path is accepted.
export type TemplateScope = {
  ancestors: ReadonlySet<string>
  declared: ReadonlyMap<string, readonly string[]>
  objects: ReadonlyMap<string, readonly string[]>
}

// Whether a value is read as a template: a string containing "{{".
export function isTemplate(value: unknown): value is string {
  return typeof value === 'string' && value.includes('{{')
}

// Whether a string is usable as an output key (`outputKeys` inputs).
export function isIdentifier(value: string): boolean {
  return KEY.test(value)
}

export function formatReference(nodeId: string, path: string): string {
  return `{{ ${nodeId}.${path} }}`
}

export function parseTemplate(template: string): ParsedTemplate {
  const parts: TemplatePart[] = []
  let rest = template
  for (;;) {
    const open = rest.indexOf('{{')
    if (open < 0) {
      if (rest !== '') parts.push({ text: rest })
      return { ok: true, parts }
    }
    if (open > 0) parts.push({ text: rest.slice(0, open) })
    const close = rest.indexOf('}}', open + 2)
    if (close < 0) return { ok: false, error: { code: 'TEMPLATE_SYNTAX', detail: 'unclosed {{' } }
    const inner = rest.slice(open + 2, close)
    const match = REFERENCE.exec(inner)
    if (!match?.[1] || !match[2]) {
      return {
        ok: false,
        error: { code: 'TEMPLATE_SYNTAX', detail: `invalid reference "${inner.trim()}"` },
      }
    }
    parts.push({ reference: { nodeId: match[1], path: match[2] } })
    rest = rest.slice(close + 2)
  }
}

export function templateReferences(template: string): TemplateReference[] {
  const parsed = parseTemplate(template)
  if (!parsed.ok) return []
  return parsed.parts.flatMap((part) => ('reference' in part ? [part.reference] : []))
}

// The node ids a text names, even in a template still being typed.
export function referencedNodeIds(text: string): string[] {
  return [...text.matchAll(REFERENCE_HEAD)].flatMap(([, id]) => (id ? [id] : []))
}

// The first error of a template, or null: syntax, then each reference must
// target an ancestor and a key it publishes.
export function validateTemplate(template: string, scope: TemplateScope): TemplateError | null {
  const parsed = parseTemplate(template)
  if (!parsed.ok) return parsed.error
  for (const part of parsed.parts) {
    if (!('reference' in part)) continue
    const { nodeId, path } = part.reference
    if (!scope.ancestors.has(nodeId)) return { code: 'TEMPLATE_NOT_ANCESTOR', detail: nodeId }
    if (scope.declared.get(nodeId)?.includes(path)) continue
    const cut = path.search(/[.[]/)

    if (cut > 0 && scope.objects.get(nodeId)?.includes(path.slice(0, cut))) continue
    return { code: 'TEMPLATE_UNKNOWN_KEY', detail: `${nodeId}.${path}` }
  }
  return null
}
