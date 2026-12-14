import '@/i18n'
import '../../global.css'
import { QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { type ReactNode, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ApiProvider, useApi } from '@/api/provider'
import { useSessionStatus } from '@/auth/use-session-status'
import { CardListSkeleton } from '@/components/ui-kit/skeletons'
import { queryClient, watchAppFocus } from '@/lib/query-client'

function BootScreen() {
  const { t } = useTranslation()
  return <CardListSkeleton label={t('app.loading')} />
}

// Shows the boot screen until the stored session has been read once. Later
// address changes create a new session: the navigation stays mounted.
function SessionBoot({ children }: { children: ReactNode }) {
  const { session } = useApi()
  const status = useSessionStatus(session)
  const [booted, setBooted] = useState(false)

  useEffect(() => {
    if (status !== 'loading') setBooted(true)
  }, [status])

  return booted ? children : <BootScreen />
}

export default function RootLayout() {
  useEffect(() => watchAppFocus(), [])

  return (
    <QueryClientProvider client={queryClient}>
      <ApiProvider fallback={<BootScreen />}>
        <SessionBoot>
          <Stack />
        </SessionBoot>
      </ApiProvider>
      <StatusBar style="auto" />
    </QueryClientProvider>
  )
}
