import { normalizeServerUrl } from '../session/server'

describe('normalizeServerUrl', () => {
  it('keeps http and https addresses, without the trailing slash', () => {
    expect(normalizeServerUrl(' http://10.0.2.2/ ')).toBe('http://10.0.2.2')
    expect(normalizeServerUrl('https://area.example.com')).toBe('https://area.example.com')
    expect(normalizeServerUrl('http://192.168.1.10:8080/area')).toBe(
      'http://192.168.1.10:8080/area',
    )
  })

  it('rejects anything else', () => {
    expect(normalizeServerUrl('')).toBeNull()
    expect(normalizeServerUrl('localhost')).toBeNull()
    expect(normalizeServerUrl('ftp://example.com')).toBeNull()
    expect(normalizeServerUrl('http://exa mple.com')).toBeNull()
  })
})
