// Everything that depends on the server address lives here: the session and the
// API clients are built for the current address and rebuilt when it changes.

import { createRefresh } from '@area/shared/api/auth'
import { type ApiClients, createApiClients } from '@area/shared/api/client'
import { createSession, type Session } from '@area/shared/session'
import { useQueryClient } from '@tanstack/react-query'
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store'
import {
  createContext,
  type ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
} from 'react'
import { loadServerUrl, saveServerUrl } from '@/lib/server-url'

export type ApiContextValue = {
  api: ApiClients
  session: Session
  serverUrl: string
  // Takes an address returned by normalizeServerUrl and checked by the caller.
  setServerUrl: (serverUrl: string) => Promise<void>
}

const ApiContext = createContext<ApiContextValue | null>(null)

type Connection = { serverUrl: string; api: ApiClients; session: Session }

// The refresh token goes to expo-secure-store (Android Keystore), never to plain storage.
function createConnection(serverUrl: string): Connection {
  const session = createSession(
    {
      getItem: (key) => getItemAsync(key),
      setItem: (key, value) => setItemAsync(key, value),
      removeItem: (key) => deleteItemAsync(key),
    },
    createRefresh({ baseUrl: serverUrl }),
  )
  return { serverUrl, session, api: createApiClients({ baseUrl: serverUrl, session }) }
}

type ApiProviderProps = {
  children: ReactNode
  // Shown until the saved address has been read.
  fallback: ReactNode
}

export function ApiProvider({ children, fallback }: ApiProviderProps) {
  const queryClient = useQueryClient()
  const [serverUrl, setServerUrlState] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    void loadServerUrl().then((url) => {
      if (active) setServerUrlState(url)
    })
    return () => {
      active = false
    }
  }, [])

  // Rebuilt only when the address changes: the session reads the storage as soon as it exists.
  const connection = useMemo(
    () => (serverUrl === null ? null : createConnection(serverUrl)),
    [serverUrl],
  )

  const setServerUrl = useCallback(
    async (nextUrl: string) => {
      // The old session's tokens belong to the old server: they go first, then
      // the cache, so that nothing fetched from the old server stays on screen.
      if (connection) await connection.session.clear()
      queryClient.clear()
      await saveServerUrl(nextUrl)
      setServerUrlState(nextUrl)
    },
    [connection, queryClient],
  )

  const value = useMemo<ApiContextValue | null>(
    () =>
      connection && {
        api: connection.api,
        session: connection.session,
        serverUrl: connection.serverUrl,
        setServerUrl,
      },
    [connection, setServerUrl],
  )

  if (value === null) return fallback
  return <ApiContext.Provider value={value}>{children}</ApiContext.Provider>
}

export function useApi(): ApiContextValue {
  const value = useContext(ApiContext)
  if (value === null) throw new Error('useApi must be used inside ApiProvider')
  return value
}
