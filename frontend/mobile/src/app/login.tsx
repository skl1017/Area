import { Redirect, Stack } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { useApi } from '@/api/provider'
import { useSessionStatus } from '@/auth/use-session-status'
import { CardListSkeleton } from '@/components/ui-kit/skeletons'
import { LoginForm } from '@/features/auth/login-form'

// Public route: the only screen shown while logged out.
export default function LoginScreen() {
  const { t } = useTranslation()
  const { session } = useApi()
  const status = useSessionStatus(session)

  if (status === 'loading') return <CardListSkeleton label={t('app.loading')} />
  if (status === 'loggedIn') return <Redirect href="/" />

  return (
    <>
      <Stack.Screen options={{ title: t('auth.login.title') }} />
      <LoginForm />
    </>
  )
}
