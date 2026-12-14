import { beforeEach, describe, expect, it, vi } from 'vitest'

const secureStore = vi.hoisted(() => new Map<string, string>())

vi.mock('expo-secure-store', () => ({
  getItemAsync: vi.fn(async (key: string) => secureStore.get(key) ?? null),
  setItemAsync: vi.fn(async (key: string, value: string) => {
    secureStore.set(key, value)
  }),
}))

import { DEFAULT_API_URL } from './config'
import {
  isServerReachable,
  loadServerUrl,
  normalizeServerUrl,
  SERVER_URL_KEY,
  saveServerUrl,
} from './server-url'

beforeEach(() => {
  secureStore.clear()
  vi.restoreAllMocks()
})

describe('normalizeServerUrl', () => {
  it('keeps an http(s) origin and drops trailing slashes and spaces', () => {
    expect(normalizeServerUrl(' https://area.example.com// ')).toBe('https://area.example.com')
    expect(normalizeServerUrl('http://10.0.2.2')).toBe('http://10.0.2.2')
  })

  it('refuses a blank value instead of falling back to the default', () => {
    expect(normalizeServerUrl('   ')).toBeNull()
  })

  it('refuses a value that is not an http(s) URL', () => {
    expect(normalizeServerUrl('area.example.com')).toBeNull()
    expect(normalizeServerUrl('ftp://area.example.com')).toBeNull()
  })
})

describe('loadServerUrl', () => {
  it('uses the default when nothing is stored', async () => {
    await expect(loadServerUrl()).resolves.toBe(DEFAULT_API_URL)
  })

  it('returns the stored address', async () => {
    secureStore.set(SERVER_URL_KEY, 'https://area.example.com/')
    await expect(loadServerUrl()).resolves.toBe('https://area.example.com')
  })

  it('uses the default and logs when the stored value is no longer valid', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined)
    secureStore.set(SERVER_URL_KEY, 'not a url')
    await expect(loadServerUrl()).resolves.toBe(DEFAULT_API_URL)
    expect(error).toHaveBeenCalled()
  })
})

describe('saveServerUrl', () => {
  it('stores the address under the area.serverUrl key', async () => {
    await saveServerUrl('https://area.example.com')
    expect(secureStore.get('area.serverUrl')).toBe('https://area.example.com')
    await expect(loadServerUrl()).resolves.toBe('https://area.example.com')
  })
})

describe('isServerReachable', () => {
  it('asks for /about.json and accepts a successful answer', async () => {
    const fetchMock = vi.fn(async () => new Response('{}', { status: 200 }))
    vi.stubGlobal('fetch', fetchMock)
    await expect(isServerReachable('https://area.example.com')).resolves.toBe(true)
    expect(fetchMock).toHaveBeenCalledWith('https://area.example.com/about.json')
    vi.unstubAllGlobals()
  })

  it('refuses an error answer', async () => {
    vi.stubGlobal('fetch', async () => new Response('', { status: 404 }))
    await expect(isServerReachable('https://area.example.com')).resolves.toBe(false)
    vi.unstubAllGlobals()
  })

  it('refuses a network failure', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Network request failed')
    })
    await expect(isServerReachable('http://10.0.2.2')).resolves.toBe(false)
    expect(warn).toHaveBeenCalled()
    vi.unstubAllGlobals()
  })
})
