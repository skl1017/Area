import '@/i18n'
import '../../global.css'
import { QueryClientProvider } from '@tanstack/react-query'
import { SplashScreen, Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { ApiProvider, useApi } from '@/api/provider'
import { useSessionStatus } from '@/auth/use-session-status'
import { queryClient } from '@/lib/query-client'

void SplashScreen.preventAutoHideAsync()

function RootNavigator() {
  const { session } = useApi()
  const status = useSessionStatus(session)

  if (status === 'loading') return null

  const loggedIn = status === 'loggedIn'

  return (
    <Stack>
      <Stack.Screen name="server" />
      <Stack.Protected guard={loggedIn} redirectTo="login">
        <Stack.Screen name="(app)" options={{ headerShown: false }} />
      </Stack.Protected>
      <Stack.Protected guard={!loggedIn}>
        <Stack.Screen name="login" />
      </Stack.Protected>
    </Stack>
  )
}

export default function RootLayout() {
  return (
    <QueryClientProvider client={queryClient}>
      <ApiProvider fallback={null}>
        <RootNavigator />
      </ApiProvider>
      <StatusBar style="auto" />
    </QueryClientProvider>
  )
}
