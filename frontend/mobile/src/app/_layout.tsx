import '@/i18n'
import '../../global.css'
import { QueryClientProvider } from '@tanstack/react-query'
import { Stack } from 'expo-router'
import { StatusBar } from 'expo-status-bar'
import { useEffect } from 'react'
import { queryClient, watchAppFocus } from '@/lib/query-client'

export default function RootLayout() {
  useEffect(() => watchAppFocus(), [])

  return (
    <QueryClientProvider client={queryClient}>
      <Stack />
      <StatusBar style="auto" />
    </QueryClientProvider>
  )
}
