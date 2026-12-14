// 10.0.2.2 is the host machine seen from the Android emulator.
export const DEFAULT_API_URL = 'http://10.0.2.2'

// Gateway origin from the configuration, without a trailing slash.
export function resolveApiUrl(value: string | undefined): string {
  const url = value?.trim() || DEFAULT_API_URL
  if (!/^https?:\/\/[^\s/]+/.test(url)) {
    throw new Error(`EXPO_PUBLIC_API_URL must be an http(s) URL, got "${url}"`)
  }
  return url.replace(/\/+$/, '')
}
