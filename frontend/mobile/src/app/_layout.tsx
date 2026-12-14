import '../i18n'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect, useState } from 'react'
import { loadServerUrl } from '../session/server'
import { loadSession } from '../session/tokens'

const queryClient = new QueryClient()

// Reads the saved server and session before the first screen, so that no
// screen renders with a half-loaded state.
export default function RootLayout() {
  const [ready, setReady] = useState(false)
  useEffect(() => {
    void Promise.all([loadServerUrl(), loadSession()]).finally(() => setReady(true))
  }, [])
  if (!ready) return null

  return (
    <QueryClientProvider client={queryClient}>
      <Stack />
      <StatusBar style="auto" />
    </QueryClientProvider>
  )
}
