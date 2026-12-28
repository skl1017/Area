// Writes of the auth feature. Their errors are shown inline by the forms.
import { register, resendVerification } from '@area/shared/api/auth'
import type { RegisterInput } from '@area/shared/api/types'
import { useMutation } from '@tanstack/react-query'
import { useApi } from '@/api/provider'
import { startGoogleLogin } from '@/features/auth/google-login'

export function useRegister() {
  const { api } = useApi()
  return useMutation({
    mutationFn: (body: RegisterInput) => register(api, body),
    onError: (error) => console.error('Registration failed', error),
  })
}

// The server always answers 202, whether the account exists or not.
export function useResendVerification() {
  const { api } = useApi()
  return useMutation({
    mutationFn: (email: string) => resendVerification(api, { email }),
    onError: (error) => console.error('Resending the confirmation e-mail failed', error),
  })
}

export function useStartGoogleLogin() {
  const { api } = useApi()
  return useMutation({
    mutationFn: () => startGoogleLogin(api),
    onError: (error) => console.error('Starting the Google login failed', error),
  })
}
