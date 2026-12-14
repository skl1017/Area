// The server the app talks to, chosen by the user and kept on the device.
// Tokens belong to one server: changing server ends the session.
import AsyncStorage from '@react-native-async-storage/async-storage'
import { useSyncExternalStore } from 'react'
import { clearSession } from './tokens'

const SERVER_KEY = 'area.serverUrl'

let current: string | null = null
const listeners = new Set<() => void>()

function notify(): void {
  for (const listener of listeners) listener()
}

// `http(s)://host[:port][/path]` without a trailing slash, or null when the
// input is not such an address.
export function normalizeServerUrl(input: string): string | null {
  const url = input.trim().replace(/\/+$/, '')
  return /^https?:\/\/[^\s/?#:]+(:\d{1,5})?(\/[^\s?#]*)?$/i.test(url) ? url : null
}

export async function loadServerUrl(): Promise<void> {
  current = await AsyncStorage.getItem(SERVER_KEY)
  notify()
}

export function getServerUrl(): string | null {
  return current
}

export async function setServerUrl(url: string): Promise<void> {
  if (url !== current) await clearSession()
  current = url
  await AsyncStorage.setItem(SERVER_KEY, url)
  notify()
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

export function useServerUrl(): string | null {
  return useSyncExternalStore(subscribe, getServerUrl)
}

// Tests only.
export function resetServerForTests(): void {
  current = null
}
