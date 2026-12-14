// Everything that depends on the server address lives here: the session and the
// API clients are built for the current address and rebuilt when it changes.

import { createRefresh } from '@area/shared/api/auth'
import { type ApiClients, createApiClients } from '@area/shared/api/client'
import { createSession, type Session } from '@area/shared/session'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store'
import { createContext, type ReactNode, useCallback, useContext, useEffect, useMemo } from 'react'
import { bindSessionSplash } from '@/auth/session-splash'
import { mobileKeys } from '@/lib/mobile-keys'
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
  const serverUrlQuery = useQuery({
    queryKey: mobileKeys.serverUrl,
    queryFn: loadServerUrl,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  })

  const connection = useMemo(
    () => (serverUrlQuery.data !== undefined ? createConnection(serverUrlQuery.data) : null),
    [serverUrlQuery.data],
  )

  // Subscription lifecycle only: splash hides when session.ready completes.
  useEffect(() => {
    if (connection === null) return
    return bindSessionSplash(connection.session)
  }, [connection])

  const setServerUrl = useCallback(
    async (nextUrl: string) => {
      if (connection) await connection.session.clear()
      queryClient.clear()
      await saveServerUrl(nextUrl)
      queryClient.setQueryData(mobileKeys.serverUrl, nextUrl)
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

  if (serverUrlQuery.isPending || value === null) return fallback
  return <ApiContext.Provider value={value}>{children}</ApiContext.Provider>
}

export function useApi(): ApiContextValue {
  const value = useContext(ApiContext)
  if (value === null) throw new Error('useApi must be used inside ApiProvider')
  return value
}
