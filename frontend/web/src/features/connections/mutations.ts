import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { authorizeConnection, connectionKeys, deleteConnection } from '@/api/connections'
import { apiErrorMessage } from '@/lib/api-error'

// Starts the OAuth2 flow of a service: on success the browser leaves for the
// provider, which brings the user back to /connections/callback. The error is
// shown inline by the caller (FormAlert, focused).
export function useAuthorizeConnection() {
  return useMutation({
    mutationFn: authorizeConnection,
    onSuccess: (url) => window.location.assign(url),
    onError: (error) => console.error('Starting the connection failed', error),
  })
}

export function useDeleteConnection() {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: deleteConnection,
    onSuccess: () => toast.success(t('connections.disconnected')),
    onError: (error) => {
      console.error('Disconnecting the account failed', error)
      toast.error(apiErrorMessage(t, error))
    },
    // Also after a failure: a 404 means the connection is already gone.
    onSettled: () => queryClient.invalidateQueries({ queryKey: connectionKeys.all }),
  })
}
