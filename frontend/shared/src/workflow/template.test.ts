import { describe, expect, it } from 'vitest'
// The rules shared with the Worker (Go) and workflow-service (Ruby).
import shared from '../../../../backend/shared-node/template/testdata/cases.json'
import {
  formatReference,
  isTemplate,
  parseTemplate,
  type TemplateScope,
  templateReferences,
  validateTemplate,
} from './template'

// Codes of shared-node/template, as workflow-service maps them.
const CODES: Record<string, string> = {
  SYNTAX: 'TEMPLATE_SYNTAX',
  NOT_AN_ANCESTOR: 'TEMPLATE_NOT_ANCESTOR',
  UNDECLARED_KEY: 'TEMPLATE_UNKNOWN_KEY',
}

const scope: TemplateScope = {
  ancestors: new Set(shared.ancestors),
  declared: new Map(Object.entries(shared.declared)),
  objects: new Map(),
}

describe('validateTemplate replays shared-node/template/testdata/cases.json', () => {
  it.each(shared.cases)('$name', (testCase) => {
    const error = 'error' in testCase ? testCase.error : undefined
    // MISSING_VALUE is found when the Worker resolves, not on save.
    const expected = error && CODES[error] ? CODES[error] : null

    expect(validateTemplate(testCase.template, scope)?.code ?? null).toBe(expected)
  })
})

describe('validateTemplate', () => {
  it('accepts any path below an output of type object or file', () => {
    const objects: TemplateScope = {
      ancestors: new Set(['trigger']),
      declared: new Map([['trigger', ['author', 'title']]]),
      objects: new Map([['trigger', ['author']]]),
    }

    expect(validateTemplate('{{ trigger.author.login }}', objects)).toBeNull()
    expect(validateTemplate('{{ trigger.title.length }}', objects)?.code).toBe(
      'TEMPLATE_UNKNOWN_KEY',
    )
  })

  it('accepts array index below an object output', () => {
    const scope: TemplateScope = {
      ancestors: new Set(['trigger']),
      declared: new Map([['trigger', ['body']]]),
      objects: new Map([['trigger', ['body']]]),
    }

    expect(validateTemplate('{{ trigger.body.labels[0] }}', scope)).toBeNull()
    expect(validateTemplate('{{ trigger.body[0] }}', scope)).toBeNull()
  })

  it('refuses array index below array or string outputs', () => {
    const withArray: TemplateScope = {
      ancestors: new Set(['trigger']),
      declared: new Map([['trigger', ['labels']]]),
      objects: new Map([['trigger', []]]),
    }
    const withString: TemplateScope = {
      ancestors: new Set(['trigger']),
      declared: new Map([['trigger', ['title']]]),
      objects: new Map([['trigger', []]]),
    }

    expect(validateTemplate('{{ trigger.labels[0] }}', withArray)?.code).toBe(
      'TEMPLATE_UNKNOWN_KEY',
    )
    expect(validateTemplate('{{ trigger.title[0] }}', withString)?.code).toBe(
      'TEMPLATE_UNKNOWN_KEY',
    )
  })

  it('never resolves prototype keys of the scope', () => {
    const empty: TemplateScope = { ancestors: new Set(), declared: new Map(), objects: new Map() }

    expect(validateTemplate('{{ __proto__.constructor }}', empty)?.code).toBe(
      'TEMPLATE_NOT_ANCESTOR',
    )
  })
})

describe('parseTemplate', () => {
  it('splits text and references', () => {
    expect(parseTemplate('Issue #{{ trigger.number }}: {{trigger.title}}')).toEqual({
      ok: true,
      parts: [
        { text: 'Issue #' },
        { reference: { nodeId: 'trigger', path: 'number' } },
        { text: ': ' },
        { reference: { nodeId: 'trigger', path: 'title' } },
      ],
    })
    expect(templateReferences('{{ node_1.a.b }} and {{ x }}')).toEqual([])
    expect(templateReferences('{{ node_1.a.b }}')).toEqual([{ nodeId: 'node_1', path: 'a.b' }])
  })

  it('tells templates from plain values', () => {
    expect(isTemplate('a {{ b.c }}')).toBe(true)
    expect(isTemplate('a }} b')).toBe(false)
    expect(isTemplate(42)).toBe(false)
    expect(formatReference('trigger', 'title')).toBe('{{ trigger.title }}')
  })
})
