import { useTranslation } from 'react-i18next'
import { View } from 'react-native'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { useResendVerification } from '@/features/auth/mutations'
import { apiErrorKey } from '@/lib/api-error'

// The server answers 202 whether the account exists or not: the message stays
// neutral.
export function ResendButton({ email }: { email: string }) {
  const { t } = useTranslation()
  const resend = useResendVerification()

  return (
    <View className="gap-2">
      <Button variant="outline" disabled={resend.isPending} onPress={() => resend.mutate(email)}>
        <Text>{t('auth.resend.button')}</Text>
      </Button>
      {resend.isSuccess && <Text accessibilityLiveRegion="polite">{t('auth.resend.sent')}</Text>}
      {resend.isError && (
        <Text className="text-destructive" role="alert">
          {t(apiErrorKey(resend.error))}
        </Text>
      )}
    </View>
  )
}
