// Masks the secret path segment of a custom webhook URL for display.
export function maskCustomHookUrl(hookUrl: string): { displayUrl: string; isMasked: boolean } {
  try {
    const url = new URL(hookUrl)
    const segments = url.pathname.split('/').filter(Boolean)
    if (segments.length < 3) return { displayUrl: hookUrl, isMasked: false }
    const token = segments.at(-1)
    if (!token) return { displayUrl: hookUrl, isMasked: false }
    segments[segments.length - 1] = '••••••••'
    url.pathname = `/${segments.join('/')}`
    return { displayUrl: url.toString(), isMasked: true }
  } catch {
    return { displayUrl: hookUrl, isMasked: false }
  }
}
