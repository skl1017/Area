// Every call to auth-service, as TanStack Query hooks. Pages never call the
// client directly. They use rawAuthClient (no Bearer middleware): a 401 on a
// public route means wrong credentials, not an expired session.
import { useMutation } from '@tanstack/react-query'
import { saveTokens } from '../auth/session'
import type { components } from '@area/shared/api/generated/auth'
import { type ApiError, send } from '@area/shared/api/problem'
import { rawAuthClient } from './raw'

type Schemas = components['schemas']

export function useRegister() {
  return useMutation<Schemas['User'], ApiError, Schemas['RegisterInput']>({
    mutationFn: (body) => send(() => rawAuthClient.POST('/api/v1/auth/register', { body })),
  })
}

export function useVerifyEmail() {
  return useMutation<void, ApiError, Schemas['VerifyEmailInput']>({
    mutationFn: async (body) => {
      await send(() => rawAuthClient.POST('/api/v1/auth/verify-email', { body }))
    },
  })
}

// The server always answers 202, whether the account exists or not.
export function useResendVerification() {
  return useMutation<void, ApiError, Schemas['ResendInput']>({
    mutationFn: async (body) => {
      await send(() => rawAuthClient.POST('/api/v1/auth/verify-email/resend', { body }))
    },
  })
}

// Stores the session as soon as the server accepts the credentials.
export function useLogin() {
  return useMutation<void, ApiError, Schemas['LoginInput']>({
    mutationFn: async (body) => {
      saveTokens(await send(() => rawAuthClient.POST('/api/v1/auth/login', { body })))
    },
  })
}

// Revokes the refresh token on the server. The caller has already cleared the
// local session: a failure only leaves a token that nobody holds any more.
export function useLogout() {
  return useMutation<void, ApiError, Schemas['RefreshInput']>({
    mutationFn: async (body) => {
      await send(() => rawAuthClient.POST('/api/v1/auth/logout', { body }))
    },
  })
}
