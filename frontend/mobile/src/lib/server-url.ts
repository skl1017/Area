// The gateway address the user chose, kept in expo-secure-store next to the
// session. Changing it is handled by ApiProvider, which resets the session.
import { getItemAsync, setItemAsync } from 'expo-secure-store'
import { resolveApiUrl } from './config'

export const SERVER_URL_KEY = 'area.serverUrl'

// EXPO_PUBLIC_API_URL, else the emulator address (see resolveApiUrl).
export function defaultServerUrl(): string {
  return resolveApiUrl(process.env.EXPO_PUBLIC_API_URL)
}

// The normalized origin, or null when the input is not an http(s) URL. A blank
// input is refused here: resolveApiUrl would silently use the default instead.
export function normalizeServerUrl(input: string): string | null {
  if (input.trim() === '') return null
  try {
    return resolveApiUrl(input.trim())
  } catch {
    // The caller turns null into a translated message: this is user input, not a failure.
    return null
  }
}

export async function loadServerUrl(): Promise<string> {
  let stored: string | null
  try {
    stored = await getItemAsync(SERVER_URL_KEY)
  } catch (error) {
    console.error('Server address could not be read, the default is used', error)
    return defaultServerUrl()
  }
  if (stored === null) return defaultServerUrl()
  const normalized = normalizeServerUrl(stored)
  if (normalized === null) {
    console.error(`Stored server address "${stored}" is invalid, the default is used`)
    return defaultServerUrl()
  }
  return normalized
}

// Stores a value returned by normalizeServerUrl.
export function saveServerUrl(serverUrl: string): Promise<void> {
  return setItemAsync(SERVER_URL_KEY, serverUrl)
}

// Asks the server for its public catalog description. Any failure means the
// address does not lead to an AREA server.
export async function isServerReachable(serverUrl: string): Promise<boolean> {
  try {
    const response = await fetch(`${serverUrl}/about.json`)
    return response.ok
  } catch (error) {
    console.warn('Server address is unreachable', error)
    return false
  }
}
