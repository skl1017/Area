import * as client from "openid-client";
import { oidcLoginRequests } from "../db/schema.js";
import { db } from "./drizzle.js";
import type { OidcProvider, OidcProviderName } from "./oidc.js";

// Pending OIDC logins, between the start route and the provider's callback.

// Time the user has to log in at the provider.
export const LOGIN_REQUEST_TTL_MS = 10 * 60 * 1000;

// What the client sent to the start route: its own half of the flow.
export type ClientLoginRequest = {
  redirectUri: string;
  state: string;
  codeChallenge: string;
};

// Stores the request with fresh state, nonce and PKCE verifier for the
// provider, and returns the provider's authorization URL.
export async function startOidcLogin(
  name: OidcProviderName,
  provider: OidcProvider,
  request: ClientLoginRequest,
): Promise<URL> {
  const state = client.randomState();
  const nonce = client.randomNonce();
  const codeVerifier = client.randomPKCECodeVerifier();
  
  const url = await provider.authorizationUrl({ state, nonce, codeVerifier });
  await db.insert(oidcLoginRequests).values({
    state,
    provider: name,
    nonce,
    codeVerifier,
    clientRedirectUri: request.redirectUri,
    clientState: request.state,
    clientCodeChallenge: request.codeChallenge,
    expiresAt: new Date(Date.now() + LOGIN_REQUEST_TTL_MS),
  });
  return url;
}
