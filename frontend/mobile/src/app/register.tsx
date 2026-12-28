import { Stack } from 'expo-router'
import { useTranslation } from 'react-i18next'
import { RegisterForm } from '@/features/auth/register-form'

export default function RegisterScreen() {
  const { t } = useTranslation()

  return (
    <>
      <Stack.Screen options={{ title: t('auth.register.title') }} />
      <RegisterForm />
    </>
  )
}
