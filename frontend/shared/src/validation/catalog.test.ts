import { describe, expect, it } from 'vitest'
import type { CatalogInput } from '../api/types'
import { index } from '../test/fixtures'
import type { TemplateScope } from '../workflow/template'
import { configSchema, inputSchema } from './catalog'

function node(type: string) {
  const entry = index.get(type)
  if (!entry) throw new Error(`no ${type} in the fixture`)
  return entry.node
}

function input(overrides: Partial<CatalogInput>): CatalogInput {
  return {
    key: 'value',
    type: 'string',
    required: false,
    templatable: true,
    secret: false,
    labelKey: 'test.value',
    hasOptions: false,
    ...overrides,
  }
}

function issue(schema: ReturnType<typeof inputSchema>, value: unknown) {
  const result = schema.safeParse(value)
  return result.success ? null : result.error.issues[0]?.message
}

describe('inputSchema reads values as the contract does', () => {
  it.each([
    // A string of a templatable input is read as the Worker reads it.
    ['number', true, '42', null],
    ['number', true, ' -1.5e3 ', null],
    ['number', true, 'Infinity', null],
    ['number', true, 'forty', 'INVALID_INPUT_TYPE'],
    ['number', true, '0x1F', 'INVALID_INPUT_TYPE'],
    ['number', true, '', null],
    ['boolean', true, 'true', null],
    ['boolean', true, 'yes', 'INVALID_INPUT_TYPE'],
    ['object', true, '{}', 'INVALID_INPUT_TYPE'],
    ['email', true, 'not checked here', null],
    // Other values keep their JSON type.
    ['number', false, '42', 'INVALID_INPUT_TYPE'],
    ['number', false, 42, null],
    ['boolean', false, false, null],
    ['array', false, ['a'], null],
    ['array', false, {}, 'INVALID_INPUT_TYPE'],
    ['object', false, { a: 1 }, null],
    ['object', false, [], 'INVALID_INPUT_TYPE'],
    ['file', false, { ref: 'r', mimeType: 'image/png', size: 1 }, null],
    ['file', false, { mimeType: 'image/png' }, 'INVALID_INPUT_TYPE'],
    // A type this client does not know is shown, and accepted, as text.
    ['color', false, 'red', null],
  ] as const)('%s (templatable: %s) %j → %s', (type, templatable, value, expected) => {
    expect(
      issue(inputSchema(input({ type: type as CatalogInput['type'], templatable })), value),
    ).toBe(expected)
  })

  it('requires a value, "" included, and leaves an optional one unset', () => {
    expect(issue(inputSchema(input({ required: true })), undefined)).toBe('MISSING_INPUT')
    expect(issue(inputSchema(input({ required: true })), '')).toBe('MISSING_INPUT')
    expect(issue(inputSchema(input({ required: true })), null)).toBe('MISSING_INPUT')
    expect(issue(inputSchema(input({})), undefined)).toBeNull()
  })

  it('checks options and output keys', () => {
    const options = input({ options: [{ value: 'eq', labelKey: 'eq' }] })
    const keys = input({ type: 'array', templatable: false, outputKeys: true })

    expect(issue(inputSchema(options), 'eq')).toBeNull()
    expect(issue(inputSchema(options), 'gt')).toBe('INVALID_INPUT_TYPE')
    expect(issue(inputSchema(keys), ['priority', 'team_2'])).toBeNull()
    expect(issue(inputSchema(keys), ['a', 'a'])).toBe('INVALID_INPUT_TYPE')
    expect(issue(inputSchema(keys), ['2fast'])).toBe('INVALID_INPUT_TYPE')
  })

  it('checks a catalog pattern on literal strings, not on templates', () => {
    const repo = input({
      required: true,
      templatable: true,
      pattern: '^[^/]+/[^/]+$',
    })

    expect(issue(inputSchema(repo), 'acme/api')).toBeNull()
    expect(issue(inputSchema(repo), 'acme')).toBe('INVALID_INPUT_TYPE')
    expect(issue(inputSchema(repo), 'acme/api/extra')).toBe('INVALID_INPUT_TYPE')
    expect(issue(inputSchema(repo), '{{ trigger.repo }}')).toBeNull()
  })

  it('checks references: syntax alone, or against a scope', () => {
    const scope: TemplateScope = {
      ancestors: new Set(['trigger']),
      declared: new Map([['trigger', ['title']]]),
      objects: new Map(),
    }

    expect(issue(inputSchema(input({})), '{{ trigger.title }}')).toBeNull()
    expect(issue(inputSchema(input({})), '{{ trigger.title | upper }}')).toBe('TEMPLATE_SYNTAX')
    expect(issue(inputSchema(input({ templatable: false })), '{{ trigger.title }}')).toBe(
      'NOT_TEMPLATABLE',
    )
    expect(issue(inputSchema(input({}), scope), '{{ trigger.body }}')).toBe('TEMPLATE_UNKNOWN_KEY')
    expect(issue(inputSchema(input({}), scope), '{{ node_1.url }}')).toBe('TEMPLATE_NOT_ANCESTOR')
    expect(issue(inputSchema(input({ type: 'number' }), scope), '{{ trigger.title }}')).toBeNull()
  })
})

describe('configSchema', () => {
  it('places each issue on its input key', () => {
    const result = configSchema(node('github.comment_issue')).safeParse({
      repo: 'acme/api',
      issueNumber: 'twelve',
      locked: 'true',
      color: 'red',
    })

    expect(result.success).toBe(false)
    expect(result.error?.issues.map((i) => [i.path.join('.'), i.message])).toEqual([
      ['issueNumber', 'INVALID_INPUT_TYPE'],
      ['body', 'MISSING_INPUT'],
      ['locked', 'INVALID_INPUT_TYPE'],
      ['color', 'UNKNOWN_INPUT'],
    ])
  })

  it('accepts a valid config', () => {
    const result = configSchema(node('core.condition')).safeParse({
      left: '{{ trigger.labels }}',
      operator: 'contains',
      right: 'critical',
    })

    expect(result.success).toBe(true)
  })
})
