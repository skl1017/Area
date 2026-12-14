// Google login (OIDC code flow + PKCE, doc/api/README.md). The verifier and the
// state live in sessionStorage: they survive the round trip to Google, in this
// tab only, and are read once.
import { createPkce, type PkceCrypto } from '@area/shared/api/auth'
import { ApiError, send } from '@area/shared/api/problem'
import { queryOptions } from '@tanstack/react-query'
import { exchangeOidcCode, oidcStartUrl } from '@/api/auth'
import { safeNext } from '@/lib/safe-next'

const PENDING_KEY = 'area.oidc'
// Must be in OIDC_REDIRECT_URIS on the server.
const CALLBACK_PATH = '/auth/callback'

type PendingLogin = {
  state: string
  verifier: string
  redirectUri: string
  // Where to go once logged in.
  next: string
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

const webCrypto: PkceCrypto = {
  getRandomValues: (bytes) => crypto.getRandomValues(bytes),
  sha256: (data) => crypto.subtle.digest('SHA-256', data),
}

function isPendingLogin(value: unknown): value is PendingLogin {
  return (
    typeof value === 'object' &&
    value !== null &&
    'state' in value &&
    typeof value.state === 'string' &&
    'verifier' in value &&
    typeof value.verifier === 'string' &&
    'redirectUri' in value &&
    typeof value.redirectUri === 'string' &&
    'next' in value &&
    typeof value.next === 'string'
  )
}

// Reads and forgets the login in progress: a state works once.
function takePendingLogin(): PendingLogin | null {
  const raw = sessionStorage.getItem(PENDING_KEY)
  sessionStorage.removeItem(PENDING_KEY)
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    return isPendingLogin(value) ? value : null
  } catch (error) {
    console.error('The stored Google login is unreadable', error)
    return null
  }
}

// The login starts with a navigation, so a refusal of the server (provider
// disabled or unreachable, return address not allowed) would show as a raw JSON
// page. The URL is asked first, without following its redirect, so that the
// refusal is explained on the login page instead.
async function checkStart(url: string): Promise<void> {
  let response: Response
  try {
    response = await fetch(new Request(url, { redirect: 'manual' }))
  } catch (cause) {
    throw new ApiError(null, { cause })
  }
  // An unfollowed redirect is opaque: status 0 in a browser.
  if (response.status >= 400) {
    await send(async () => ({ error: await response.json(), response }))
  }
}

// Leaves for Google. `next`: the page to open once logged in.
export async function startGoogleLogin(next: string): Promise<void> {
  const { verifier, challenge, state } = await createPkce(webCrypto)
  const redirectUri = `${window.location.origin}${CALLBACK_PATH}`
  const url = oidcStartUrl({ provider: 'google', redirectUri, state, codeChallenge: challenge })
  await checkStart(url)
  const pending: PendingLogin = { state, verifier, redirectUri, next }
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending))
  window.location.assign(url)
}

async function completeGoogleLogin({
  code,
  state,
  error,
}: OidcCallbackSearch): Promise<OidcOutcome> {
  const pending = takePendingLogin()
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
    queryFn: () => completeGoogleLogin(search),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}
