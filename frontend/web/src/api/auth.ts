// auth-service, bound to the web clients. Mutation hooks live in
// features/auth; this module only exposes calls and queryOptions().
import {
  exchangeOidcCode as exchangeOidcCodeWith,
  login as loginWith,
  meQueryOptions,
  type OidcStart,
  oidcStartUrl as oidcStartUrlWith,
  register as registerWith,
  resendVerification as resendVerificationWith,
  revokeRefreshToken as revokeRefreshTokenWith,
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
import { takePendingOidcLogin } from '@/lib/oidc-pending'
import { safeNext } from '@/lib/safe-next'

export type { OidcStart } from '@area/shared/api/auth'

// Where auth-service sends the browser back. Must be in OIDC_REDIRECT_URIS on
// the server.
export const OIDC_CALLBACK_PATH = '/auth/callback'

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

// Ends the local session at once, whatever the network, and returns the
// refresh token left to revoke (null when there was no session).
export function endSession(): string | null {
  const refreshToken = api.session.getRefreshToken()
  void api.session.clear()
  return refreshToken
}

// Revokes a refresh token and its family on the server (always 204).
export function revokeRefreshToken(refreshToken: string): Promise<void> {
  return revokeRefreshTokenWith(api, { refreshToken })
}

// Where the browser navigates to start a Google (OIDC) login.
export function oidcStartUrl(start: OidcStart): string {
  return oidcStartUrlWith(api, start)
}

// Exchanges the code of /auth/callback, then stores the session.
export function exchangeOidcCode(body: OidcTokenInput): Promise<void> {
  return exchangeOidcCodeWith(api, body)
}

// Errors auth-service can put in `?error=` (contract v0, oidcCallback).
const PROVIDER_ERRORS = [
  'access_denied',
  'account_link_required',
  'email_not_verified',
  'server_error',
] as const

export type OidcRefusal = (typeof PROVIDER_ERRORS)[number] | 'invalid_state'

export type OidcCallbackSearch = {
  code?: string
  state?: string
  error?: string
}

export type OidcOutcome =
  { status: 'loggedIn'; next: string } | { status: 'refused'; reason: OidcRefusal }

// Checks the state against the login started in this tab, then exchanges the
// code. A refusal of the provider or a forged state is an outcome, not an error.
async function completeOidcLogin({ code, state, error }: OidcCallbackSearch): Promise<OidcOutcome> {
  const pending = takePendingOidcLogin()
  if (!pending || pending.state !== state) return { status: 'refused', reason: 'invalid_state' }
  if (error !== undefined || !code) {
    const reason = PROVIDER_ERRORS.find((known) => known === error) ?? 'server_error'
    return { status: 'refused', reason }
  }
  try {
    await exchangeOidcCode({
      code,
      codeVerifier: pending.verifier,
      redirectUri: pending.redirectUri,
    })
  } catch (cause) {
    console.error('Exchanging the Google login code failed', cause)
    throw cause
  }
  return { status: 'loggedIn', next: safeNext(pending.next) }
}

// The callback runs once per URL: the code and the state are single use, so
// nothing may run it a second time (re-render, remount, focus, reconnection).
export function oidcCallbackQuery(search: OidcCallbackSearch) {
  return queryOptions({
    queryKey: ['auth', 'oidc-callback', search] as const,
    queryFn: () => completeOidcLogin(search),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}
