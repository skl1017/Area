import { and, eq } from "drizzle-orm";
import * as client from "openid-client";
import { oidcAuthorizationCodes, oidcLoginRequests } from "../db/schema.js";
import { db } from "./drizzle.js";
import { newOpaqueToken } from "./opaque-token.js";
import type { OidcProvider, OidcProviderName } from "./oidc.js";

// Pending OIDC logins, between the start route and the provider's callback,
// and the AREA codes handed to the client at the end of the callback.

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

export type LoginRequestRow = typeof oidcLoginRequests.$inferSelect;

// Deletes and returns the pending request: a state works once. undefined
// when it is unknown, belongs to another provider or has expired.
export async function consumeLoginRequest(
  name: OidcProviderName,
  state: string,
): Promise<LoginRequestRow | undefined> {
  const [row] = await db
    .delete(oidcLoginRequests)
    .where(
      and(
        eq(oidcLoginRequests.state, state),
        eq(oidcLoginRequests.provider, name),
      ),
    )
    .returning();
  if (!row || row.expiresAt.getTime() <= Date.now()) return undefined;
  return row;
}

// Time the client has to exchange the AREA code for tokens.
export const AUTHORIZATION_CODE_TTL_MS = 60 * 1000;

// Returns the code to send to the client; only its hash is stored, bound to
// the client's PKCE challenge and redirect URI.
export async function createAuthorizationCode(input: {
  userId: string;
  redirectUri: string;
  codeChallenge: string;
}): Promise<string> {
  const { token, hash } = newOpaqueToken();
  await db.insert(oidcAuthorizationCodes).values({
    codeHash: hash,
    userId: input.userId,
    redirectUri: input.redirectUri,
    codeChallenge: input.codeChallenge,
    expiresAt: new Date(Date.now() + AUTHORIZATION_CODE_TTL_MS),
  });
  return token;
}
