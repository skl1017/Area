// Calls to auth-service. Public routes go through `api.auth` (no Bearer
// middleware): a 401 there means wrong credentials, not an expired session.
import { queryOptions } from '@tanstack/react-query'
import type { Refresh } from '../session'
import { type ApiClients, type ClientOptions, createAuthClient } from './client'
import { ApiError, send } from './problem'
import type {
  LoginInput,
  OidcProvider,
  OidcTokenInput,
  RefreshInput,
  RegisterInput,
  ResendInput,
  User,
  VerifyEmailInput,
} from './types'

export const authKeys = {
  all: ['auth'] as const,
  me: () => [...authKeys.all, 'me'] as const,
}

export function meQueryOptions(api: ApiClients) {
  return queryOptions({
    queryKey: authKeys.me(),
    queryFn: ({ signal }) => send(() => api.account.GET('/api/v1/auth/me', { signal })),
  })
}

export function register(api: ApiClients, body: RegisterInput): Promise<User> {
  return send(() => api.auth.POST('/api/v1/auth/register', { body }))
}

export async function verifyEmail(api: ApiClients, body: VerifyEmailInput): Promise<void> {
  await send(() => api.auth.POST('/api/v1/auth/verify-email', { body }))
}

// The server always answers 202, whether the account exists or not.
export async function resendVerification(api: ApiClients, body: ResendInput): Promise<void> {
  await send(() => api.auth.POST('/api/v1/auth/verify-email/resend', { body }))
}

// Stores the session as soon as the server accepts the credentials.
export async function login(api: ApiClients, body: LoginInput): Promise<void> {
  const tokens = await send(() => api.auth.POST('/api/v1/auth/login', { body }))
  await api.session.saveTokens(tokens)
}

// Revokes a refresh token and its family on the server (always 204).
export async function revokeRefreshToken(api: ApiClients, body: RefreshInput): Promise<void> {
  await send(() => api.auth.POST('/api/v1/auth/logout', { body }))
}

// Ends the local session first, then revokes the refresh token. A failed
// revocation only leaves a token that nobody holds any more: the caller may
// ignore the rejected promise after logging it.
export async function logout(api: ApiClients): Promise<void> {
  const refreshToken = api.session.getRefreshToken()
  await api.session.clear()
  if (refreshToken) await revokeRefreshToken(api, { refreshToken })
}

// The `refresh` of createSession: exchanges a refresh token on its own
// client, so the session can be created before the API clients.
export function createRefresh(options: ClientOptions): Refresh {
  const client = createAuthClient(options)
  return async (refreshToken) => {
    try {
      const { data, response } = await client.POST('/api/v1/auth/refresh', {
        body: { refreshToken },
      })
      if (data) return { status: 'refreshed', tokens: data }
      if (response.status === 401) return { status: 'rejected' }
      return { status: 'unavailable', error: new ApiError(null, { status: response.status }) }
    } catch (error) {
      return { status: 'unavailable', error }
    }
  }
}

// ---------- OIDC login (code flow + PKCE, see doc/api/README.md) ----------

export type OidcStart = {
  provider: OidcProvider
  // `<web origin>/auth/callback` or `area://auth/callback`.
  redirectUri: string
  state: string
  codeChallenge: string
}

// Where the browser (web) or a custom tab (mobile) navigates to start the
// login. It is a navigation, not a fetch: the server answers with a redirect.
export function oidcStartUrl(api: ApiClients, start: OidcStart): string {
  const query = [
    ['redirectUri', start.redirectUri],
    ['state', start.state],
    ['codeChallenge', start.codeChallenge],
    ['codeChallengeMethod', 'S256'],
  ]
    .map(([key, value]) => `${key}=${encodeURIComponent(value ?? '')}`)
    .join('&')
  const provider = encodeURIComponent(start.provider)
  return `${api.baseUrl}/api/v1/auth/oidc/${provider}/start?${query}`
}

// Exchanges the AREA code returned on the callback, then stores the session.
export async function exchangeOidcCode(api: ApiClients, body: OidcTokenInput): Promise<void> {
  const tokens = await send(() => api.auth.POST('/api/v1/auth/oidc/token', { body }))
  await api.session.saveTokens(tokens)
}

// The platform's crypto: Web Crypto on the web, expo-crypto on Android.
export type PkceCrypto = {
  getRandomValues(bytes: Uint8Array<ArrayBuffer>): Uint8Array<ArrayBuffer>
  sha256(data: Uint8Array<ArrayBuffer>): Promise<ArrayBuffer>
}

export type Pkce = { verifier: string; challenge: string; state: string }

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_'

// Base64url without padding (RFC 4648 §5), as PKCE requires.
export function base64Url(bytes: Uint8Array): string {
  let out = ''
  for (let i = 0; i < bytes.length; i += 3) {
    const a = bytes[i] ?? 0
    const b = bytes[i + 1] ?? 0
    const c = bytes[i + 2] ?? 0
    const chunk = (a << 16) | (b << 8) | c
    const chars = Math.min(4, Math.ceil(((bytes.length - i) * 8) / 6))
    for (let j = 0; j < chars; j++) out += BASE64URL[(chunk >> (18 - 6 * j)) & 63]
  }
  return out
}

function randomString(crypto: PkceCrypto, size: number): string {
  return base64Url(crypto.getRandomValues(new Uint8Array(size)))
}

// RFC 7636 S256: challenge = BASE64URL(SHA256(ASCII(verifier))).
export async function pkceChallenge(crypto: PkceCrypto, verifier: string): Promise<string> {
  const ascii = Uint8Array.from(verifier, (char) => char.charCodeAt(0))
  return base64Url(new Uint8Array(await crypto.sha256(ascii)))
}

// A verifier of 43 characters (32 random bytes) and a state of 22.
export async function createPkce(crypto: PkceCrypto): Promise<Pkce> {
  const verifier = randomString(crypto, 32)
  return {
    verifier,
    challenge: await pkceChallenge(crypto, verifier),
    state: randomString(crypto, 16),
  }
}
