// Binds oidc.ts to Expo: crypto, secure storage and the system browser.
import type { PkceCrypto } from '@area/shared/api/auth'
import type { ApiClients } from '@area/shared/api/client'
import { queryOptions } from '@tanstack/react-query'
import { CryptoDigestAlgorithm, digest, getRandomValues } from 'expo-crypto'
import { openBrowserAsync } from 'expo-web-browser'
import { completeOidcLogin, type OidcCallbackParams, prepareOidcLogin } from '@/features/auth/oidc'
import { secureStorage } from '@/lib/secure-storage'

const expoCrypto: PkceCrypto = {
  getRandomValues: (bytes) => getRandomValues(bytes),
  sha256: (data) => digest(CryptoDigestAlgorithm.SHA256, data),
}

// Opens Google in the system browser (custom tab), never in a WebView: the app
// must not be able to read the Google password. The user comes back through
// area://auth/callback, handled by the route of the same name.
export async function startGoogleLogin(api: ApiClients): Promise<void> {
  const url = await prepareOidcLogin(api, secureStorage, expoCrypto)
  // Same task as the app: the link back closes the tab instead of leaving it
  // in the recent apps.
  await openBrowserAsync(url, { createTask: false })
}

// Runs once per callback: the code and the state are single use, so nothing
// may run it a second time (re-render, remount, focus, reconnection).
export function oidcCallbackQueryOptions(api: ApiClients, params: OidcCallbackParams) {
  return queryOptions({
    queryKey: ['auth', 'oidc-callback', params] as const,
    queryFn: () => completeOidcLogin(api, secureStorage, params),
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
    retry: false,
    retryOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  })
}
