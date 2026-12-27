import type { CatalogInput } from '@area/shared/api/types'
import { describe, expect, it } from 'vitest'
import { inputControlOf } from '@/features/builder/input-field'

function catalogInput(overrides: Partial<CatalogInput> = {}): CatalogInput {
  return {
    key: 'field',
    type: 'string',
    required: false,
    templatable: false,
    secret: false,
    labelKey: 'in.field',
    hasOptions: false,
    ...overrides,
  }
}

describe('inputControlOf', () => {
  it('uses the webhook picker when resource is webhook', () => {
    expect(inputControlOf(catalogInput({ resource: 'webhook' }))).toBe('webhook')
  })

  it('keeps a plain text field for an unknown resource', () => {
    expect(inputControlOf(catalogInput({ resource: 'future-resource' }))).toBe('text')
  })

  it('prefers the webhook picker when resource is set', () => {
    expect(
      inputControlOf(
        catalogInput({
          resource: 'webhook',
          options: [{ value: 'a', labelKey: 'op.a' }],
        }),
      ),
    ).toBe('webhook')
  })
})
