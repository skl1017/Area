import { logout } from '@area/shared/api/auth'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { useApi } from '@/api/provider'
import { Button } from '@/components/ui/button'
import { Text } from '@/components/ui/text'
import { clearServerData } from '@/lib/clear-server-data'

// Ends the session. Stack.Protected on the root navigator then shows the login screen.
export function LogoutButton() {
  const { t } = useTranslation()
  const { api } = useApi()
  const queryClient = useQueryClient()

  const signOut = useMutation({
    // logout clears the local session first: the guard redirects at once, the
    // server-side revocation follows.
    mutationFn: () => logout(api),
    onError: (error) => {
      console.error('The refresh token could not be revoked on the server', error)
    },
    // Whatever the revocation gave, the next user must not see this user's data.
    onSettled: () => clearServerData(queryClient),
  })

  return (
    <Button
      variant="ghost"
      size="sm"
      disabled={signOut.isPending}
      accessibilityLabel={t('auth.logout.label')}
      onPress={() => signOut.mutate()}
    >
      <Text>{t('auth.logout.button')}</Text>
    </Button>
  )
}
