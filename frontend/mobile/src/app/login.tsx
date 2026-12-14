import { Stack } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { LoginForm } from '@/features/auth/login-form'

// Shown while logged out. Stack.Protected on the root navigator keeps authenticated routes out of reach.
export default function LoginScreen() {
  const { t } = useTranslation()

  return (
    <>
      <Stack.Screen options={{ title: t('auth.login.title') }} />
      <LoginForm />
    </>
  )
}
