// The Google (OIDC) login in progress. The PKCE verifier and the state live in
// sessionStorage: they survive the round trip to the provider, in this tab
// only, and are read once.
const PENDING_KEY = 'area.oidc'

export type PendingOidcLogin = {
  state: string
  verifier: string
  redirectUri: string
  // Where to go once logged in.
  next: string
}

function isPendingOidcLogin(value: unknown): value is PendingOidcLogin {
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

export function savePendingOidcLogin(pending: PendingOidcLogin): void {
  sessionStorage.setItem(PENDING_KEY, JSON.stringify(pending))
}

// Reads and forgets the login in progress: a state works once. An unreadable
// entry counts as no login in progress, which the callback refuses.
export function takePendingOidcLogin(): PendingOidcLogin | null {
  const raw = sessionStorage.getItem(PENDING_KEY)
  sessionStorage.removeItem(PENDING_KEY)
  if (raw === null) return null
  try {
    const value: unknown = JSON.parse(raw)
    return isPendingOidcLogin(value) ? value : null
  } catch (error) {
    console.error('The stored Google login is unreadable', error)
    return null
  }
}
