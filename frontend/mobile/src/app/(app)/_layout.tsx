// Guard of every screen that needs a session: logged out, the user goes to /login.
import { Redirect, Stack } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { useApi } from '@/api/provider'
import { useSessionStatus } from '@/auth/use-session-status'
import { CardListSkeleton } from '@/components/ui-kit/skeletons'
import { LogoutButton } from '@/features/auth/logout-button'

export default function AppLayout() {
  const { t } = useTranslation()
  const { session } = useApi()
  const status = useSessionStatus(session)

  if (status === 'loading') return <CardListSkeleton label={t('app.loading')} />
  if (status === 'loggedOut') return <Redirect href="/login" />

  return <Stack screenOptions={{ headerLeft: () => <LogoutButton /> }} />
}
