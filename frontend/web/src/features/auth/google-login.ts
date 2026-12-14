// Google login (OIDC code flow + PKCE, doc/api/README.md). The start URL is
// opened by a browser navigation, never by fetch (contract v0, startOidcLogin):
// the server answers it with a redirect to the provider.
import { createPkce, type PkceCrypto } from '@area/shared/api/auth'
import { OIDC_CALLBACK_PATH, oidcStartUrl } from '@/api/auth'
import { savePendingOidcLogin } from '@/lib/oidc-pending'

const webCrypto: PkceCrypto = {
  getRandomValues: (bytes) => crypto.getRandomValues(bytes),
  sha256: (data) => crypto.subtle.digest('SHA-256', data),
}

// Leaves for Google. `next`: the page to open once logged in.
export async function startGoogleLogin(next: string): Promise<void> {
  const { verifier, challenge, state } = await createPkce(webCrypto)
  const redirectUri = `${window.location.origin}${OIDC_CALLBACK_PATH}`
  const url = oidcStartUrl({ provider: 'google', redirectUri, state, codeChallenge: challenge })
  savePendingOidcLogin({ state, verifier, redirectUri, next })
  window.location.assign(url)
}
