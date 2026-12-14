// auth-service, bound to the web clients. Mutation hooks live in
// features/auth; this module only exposes calls and queryOptions().
import {
  exchangeOidcCode as exchangeOidcCodeWith,
  login as loginWith,
  logout as logoutWith,
  meQueryOptions,
  type OidcStart,
  oidcStartUrl as oidcStartUrlWith,
  register as registerWith,
  resendVerification as resendVerificationWith,
  verifyEmail,
} from '@area/shared/api/auth'
import type {
  LoginInput,
  OidcTokenInput,
  RegisterInput,
  ResendInput,
  User,
} from '@area/shared/api/types'
import { queryOptions } from '@tanstack/react-query'
import { api } from '@/api/client'

export type { OidcStart } from '@area/shared/api/auth'

export function meQuery() {
  return meQueryOptions(api)
}

// The confirmation link holds a single-use token: the check is cached for the
// lifetime of the page, so a re-render, a remount or a route reload never
// sends it twice.
export function verifyEmailQuery(token: string) {
  return queryOptions({
    queryKey: ['auth', 'verify-email', token] as const,
    queryFn: async () => {
      await verifyEmail(api, { token })
      return true
    },
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    retry: false,
  })
}

export function register(body: RegisterInput): Promise<User> {
  return registerWith(api, body)
}

// The server always answers 202, whether the account exists or not.
export function resendVerification(body: ResendInput): Promise<void> {
  return resendVerificationWith(api, body)
}

// Stores the session as soon as the server accepts the credentials.
export function login(body: LoginInput): Promise<void> {
  return loginWith(api, body)
}

// Ends the local session at once, then revokes the refresh token.
export function logout(): Promise<void> {
  return logoutWith(api)
}

// Where the browser navigates to start a Google (OIDC) login.
export function oidcStartUrl(start: OidcStart): string {
  return oidcStartUrlWith(api, start)
}

// Exchanges the code of /auth/callback, then stores the session.
export function exchangeOidcCode(body: OidcTokenInput): Promise<void> {
  return exchangeOidcCodeWith(api, body)
}
