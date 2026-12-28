import { useTranslation } from 'react-i18next'
import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useStartGoogleLogin } from '@/features/auth/mutations'
import { apiErrorKey } from '@/lib/api-error'

// "Continue with Google", under the login and registration forms.
export function GoogleLoginButton() {
  const { t } = useTranslation()
  const start = useStartGoogleLogin()

  return (
    <View className="gap-2">
      {start.isError && (
        <Text className="text-destructive" role="alert">
          {t(apiErrorKey(start.error))}
        </Text>
      )}
      <Button variant="outline" disabled={start.isPending} onPress={() => start.mutate()}>
        <Text>{t('auth.oidc.google')}</Text>
      </Button>
    </View>
  )
}
