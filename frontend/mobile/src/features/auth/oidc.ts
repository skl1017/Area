// Google login (OIDC code flow + PKCE, doc/api/README.md), outside React and
// outside Expo: the platform's crypto and storage are given by google-login.ts.
import { createPkce, exchangeOidcCode, oidcStartUrl, type PkceCrypto } from '@area/shared/api/auth'
import type { ApiClients } from '@area/shared/api/client'
import type { SessionStorage } from '@area/shared/session'

// Where auth-service sends the user back: the `area` scheme of app.json, then
// the route src/app/auth/callback.tsx. In OIDC_REDIRECT_URIS on the server.
export const OIDC_REDIRECT_URI = 'area://auth/callback'

const PENDING_KEY = 'area.oidc'

// The login in progress. It is stored, not kept in memory: Android may stop
// the app while the browser is in front.
type PendingOidcLogin = {
  state: string
  verifier: string
  // The server the login was started on: its code is worth nothing elsewhere.
  baseUrl: string
}

function isPendingOidcLogin(value: unknown): value is PendingOidcLogin {
  return (
    typeof value === 'object' &&
    value !== null &&
    'state' in value &&
    typeof value.state === 'string' &&
    'verifier' in value &&
    typeof value.verifier === 'string' &&
    'baseUrl' in value &&
    typeof value.baseUrl === 'string'
  )
}

// Reads and forgets the login in progress: a state works once.
async function takePending(storage: SessionStorage): Promise<PendingOidcLogin | null> {
  const raw = await storage.getItem(PENDING_KEY)
  if (raw === null) return null
  await storage.removeItem(PENDING_KEY)
  try {
    const value: unknown = JSON.parse(raw)
    return isPendingOidcLogin(value) ? value : null
  } catch (error) {
    console.error('The stored Google login is unreadable', error)
    return null
  }
}

// Prepares a login and returns the address to open in the system browser.
export async function prepareOidcLogin(
  api: ApiClients,
  storage: SessionStorage,
  crypto: PkceCrypto,
): Promise<string> {
  const { verifier, challenge, state } = await createPkce(crypto)
  const pending: PendingOidcLogin = { state, verifier, baseUrl: api.baseUrl }
  await storage.setItem(PENDING_KEY, JSON.stringify(pending))
  return oidcStartUrl(api, {
    provider: 'google',
    redirectUri: OIDC_REDIRECT_URI,
    state,
    codeChallenge: challenge,
  })
}

// Errors auth-service can put in `?error=` (contract v0, oidcCallback).
const PROVIDER_ERRORS = [
  'access_denied',
  'account_link_required',
  'email_not_verified',
  'server_error',
] as const

export type OidcRefusal = (typeof PROVIDER_ERRORS)[number] | 'invalid_state'

export type OidcCallbackParams = { code?: string; state?: string; error?: string }

export type OidcOutcome = { status: 'loggedIn' } | { status: 'refused'; reason: OidcRefusal }

// Checks the state against the login started by this app, then exchanges the
// code. A refusal or a forged state is an outcome, not an error: any app can
// open an area:// link.
export async function completeOidcLogin(
  api: ApiClients,
  storage: SessionStorage,
  { code, state, error }: OidcCallbackParams,
): Promise<OidcOutcome> {
  const pending = await takePending(storage)
  if (!pending || pending.state !== state || pending.baseUrl !== api.baseUrl) {
    return { status: 'refused', reason: 'invalid_state' }
  }
  if (error !== undefined || !code) {
    const reason = PROVIDER_ERRORS.find((known) => known === error) ?? 'server_error'
    return { status: 'refused', reason }
  }
  await exchangeOidcCode(api, {
    code,
    codeVerifier: pending.verifier,
    redirectUri: OIDC_REDIRECT_URI,
  })
  return { status: 'loggedIn' }
}
