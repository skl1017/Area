import { describe, expect, it } from 'vitest'
import { maskCustomHookUrl } from '@/features/webhooks/hook-url'

describe('maskCustomHookUrl', () => {
  it('masks the last path segment of a custom hook URL', () => {
    const url = 'https://area.test/hooks/0190b7a2-1c1e-7000-8000-000000000001/secret-token'
    const masked = maskCustomHookUrl(url)

    expect(masked.isMasked).toBe(true)
    expect(masked.displayUrl).not.toContain('secret-token')
    expect(decodeURIComponent(new URL(masked.displayUrl).pathname.split('/').at(-1) ?? '')).toBe(
      '••••••••',
    )
  })

  it('leaves GitHub-style URLs untouched', () => {
    const url = 'https://area.test/hooks/0190b7a2-1c1e-7000-8000-000000000001'
    expect(maskCustomHookUrl(url)).toEqual({ displayUrl: url, isMasked: false })
  })
})
