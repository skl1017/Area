import { describe, expect, it } from 'vitest'
import { DEFAULT_API_URL, resolveApiUrl } from './config'

describe('resolveApiUrl', () => {
  it('falls back to the emulator address', () => {
    expect(resolveApiUrl(undefined)).toBe(DEFAULT_API_URL)
    expect(resolveApiUrl('  ')).toBe(DEFAULT_API_URL)
  })

  it('removes trailing slashes, which the client paths already have', () => {
    expect(resolveApiUrl('https://area.example.com//')).toBe('https://area.example.com')
  })

  it('refuses a value that is not an http(s) URL', () => {
    expect(() => resolveApiUrl('area.example.com')).toThrow('EXPO_PUBLIC_API_URL')
  })
})
