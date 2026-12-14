// Checks a node's config against its catalog inputs, reading values the way
// the contract does (WorkflowCatalogValidator on save, the Worker's fit at
// run time): a string of a templatable input is read as the Worker reads it,
// so "42" is a number and "" leaves an optional input unset.
import type { CatalogInput, CatalogNode, Config, FieldType } from '../api/types'
import {
  isIdentifier,
  isTemplate,
  parseTemplate,
  type TemplateScope,
  validateTemplate,
} from './template'

export type ConfigErrorCode =
  | 'MISSING_INPUT'
  | 'UNKNOWN_INPUT'
  | 'INVALID_INPUT_TYPE'
  | 'NOT_TEMPLATABLE'
  | 'TEMPLATE_SYNTAX'
  | 'TEMPLATE_NOT_ANCESTOR'
  | 'TEMPLATE_UNKNOWN_KEY'

export type ConfigError = { key: string; code: ConfigErrorCode }

const TEXT_TYPES: readonly string[] = ['string', 'url', 'email', 'datetime']
// The text forms of a number that Go's strconv.ParseFloat reads (no hex).
const NUMBER_TEXT = /^[+-]?(?:\d+\.?\d*|\.\d+)(?:[eE][+-]?\d+)?$|^[+-]?(?:inf|infinity|nan)$/i

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

// Types this client knows; any other is shown and accepted as text.
const TYPE_CHECKS: Record<FieldType, (value: unknown) => boolean> = {
  string: (value) => typeof value === 'string',
  url: (value) => typeof value === 'string',
  email: (value) => typeof value === 'string',
  datetime: (value) => typeof value === 'string',
  number: (value) => typeof value === 'number' && Number.isFinite(value),
  boolean: (value) => typeof value === 'boolean',
  object: isPlainObject,
  array: Array.isArray,
  file: (value) => isPlainObject(value) && typeof value.ref === 'string',
}

function isKnownType(type: string): type is FieldType {
  return Object.hasOwn(TYPE_CHECKS, type)
}

function isOption(input: CatalogInput, value: unknown): boolean {
  const options = input.options ?? []
  return options.length === 0 || options.some((option) => option.value === value)
}

// Catalog `pattern`: a literal string must match. Empty optional values skip it.
function patternError(input: CatalogInput, value: string): ConfigErrorCode | null {
  if (!input.pattern) return null
  if (value === '' && !input.required) return null
  try {
    return new RegExp(input.pattern).test(value) ? null : 'INVALID_INPUT_TYPE'
  } catch {
    return null
  }
}

// A literal string of a templatable input goes through the Worker's fit.
function textError(input: CatalogInput, value: string): ConfigErrorCode | null {
  if (!isOption(input, value)) return 'INVALID_INPUT_TYPE'
  if (patternError(input, value)) return 'INVALID_INPUT_TYPE'
  if (TEXT_TYPES.includes(input.type) || !isKnownType(input.type)) return null
  if (value === '' && !input.required) return null
  switch (input.type) {
    case 'number':
      return NUMBER_TEXT.test(value.trim()) ? null : 'INVALID_INPUT_TYPE'
    case 'boolean':
      return value === 'true' || value === 'false' ? null : 'INVALID_INPUT_TYPE'
    default:
      return 'INVALID_INPUT_TYPE'
  }
}

// Each key is referenced as {{ nodeId.key }}: an identifier, published once.
function outputKeysError(value: unknown): ConfigErrorCode | null {
  if (!Array.isArray(value)) return 'INVALID_INPUT_TYPE'
  const valid = value.every((key) => typeof key === 'string' && isIdentifier(key))
  return valid && new Set(value).size === value.length ? null : 'INVALID_INPUT_TYPE'
}

function typeError(input: CatalogInput, value: unknown): ConfigErrorCode | null {
  if (input.outputKeys) return outputKeysError(value)
  if (!isOption(input, value)) return 'INVALID_INPUT_TYPE'
  if (typeof value === 'string' && patternError(input, value)) return 'INVALID_INPUT_TYPE'
  if (!isKnownType(input.type)) return null
  return TYPE_CHECKS[input.type](value) ? null : 'INVALID_INPUT_TYPE'
}

// The error of one input value, or null. Without a scope, references are
// checked for syntax only. Stricter than the server on one point: a required
// input left as "" is missing, since a form cannot tell it from empty.
export function inputError(
  input: CatalogInput,
  value: unknown,
  scope?: TemplateScope,
): ConfigErrorCode | null {
  if (value === undefined || value === null || (value === '' && input.required)) {
    return input.required ? 'MISSING_INPUT' : null
  }
  if (isTemplate(value)) {
    if (!input.templatable) return 'NOT_TEMPLATABLE'
    if (!scope) return parseTemplate(value).ok ? null : 'TEMPLATE_SYNTAX'
    return validateTemplate(value, scope)?.code ?? null
  }
  return input.templatable && typeof value === 'string'
    ? textError(input, value)
    : typeError(input, value)
}

// Every error of a config, in the order of the catalog inputs, then the keys
// the catalog does not declare.
export function configErrors(
  node: CatalogNode,
  config: Config,
  scope?: TemplateScope,
): ConfigError[] {
  const errors: ConfigError[] = []
  for (const input of node.inputs) {
    const code = inputError(input, config[input.key], scope)
    if (code) errors.push({ key: input.key, code })
  }
  const declared = new Set(node.inputs.map((input) => input.key))
  for (const key of Object.keys(config)) {
    if (!declared.has(key) && config[key] !== undefined) errors.push({ key, code: 'UNKNOWN_INPUT' })
  }
  return errors
}
