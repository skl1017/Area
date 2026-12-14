// Writes of the auth feature. Their errors are shown inline by the forms
// (FormAlert, focused) rather than in a toast: the user is looking at the
// form, and a toast would announce the same message twice.
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { login, logout, register, resendVerification } from '@/api/auth'
import { startGoogleLogin } from '@/features/auth/google-login'

export function useRegister() {
  return useMutation({
    mutationFn: register,
    onError: (error) => console.error('Registration failed', error),
  })
}

// The server always answers 202, whether the account exists or not.
export function useResendVerification() {
  return useMutation({
    mutationFn: resendVerification,
    onError: (error) => console.error('Resending the confirmation e-mail failed', error),
  })
}

export function useLogin() {
  return useMutation({
    mutationFn: login,
    onError: (error) => console.error('Login failed', error),
  })
}

// On success the browser leaves for Google, which brings it back to
// /auth/callback.
export function useStartGoogleLogin() {
  return useMutation({
    mutationFn: startGoogleLogin,
    onError: (error) => console.error('Starting the Google login failed', error),
  })
}

// Clears the local session at once, then revokes the refresh token. A failed
// revocation only leaves a token that nobody holds any more. The cache holds
// the previous user's data: it goes with the session.
export function useLogout() {
  const queryClient = useQueryClient()
  return useMutation({
    mutationFn: () => {
      const revoked = logout()
      queryClient.clear()
      return revoked
    },
    onError: (error) => console.error('Revoking the refresh token failed', error),
  })
}
