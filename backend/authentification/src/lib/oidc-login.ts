import { createHash, timingSafeEqual } from "node:crypto";
import { and, eq, gt, isNull, lte, sql } from "drizzle-orm";
import * as client from "openid-client";
import { oidcAuthorizationCodes, oidcLoginRequests } from "../db/schema.js";
import { db } from "./drizzle.js";
import { hashOpaqueToken, newOpaqueToken } from "./opaque-token.js";
import type { OidcProvider, OidcProviderName } from "./oidc.js";

export const LOGIN_REQUEST_TTL_MS = 10 * 60 * 1000;

export type ClientLoginRequest = {
  redirectUri: string;
  state: string;
  codeChallenge: string;
};

export async function startOidcLogin(
  name: OidcProviderName,
  provider: OidcProvider,
  request: ClientLoginRequest,
): Promise<URL> {
  const state = client.randomState();
  const nonce = client.randomNonce();
  const codeVerifier = client.randomPKCECodeVerifier();

  const url = await provider.authorizationUrl({ state, nonce, codeVerifier });
  await purgeExpiredOidcRows();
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

// Abandoned logins and spent codes, cleaned up by each new login. A used code
// stays until it expires, so a reuse still meets it.
export async function purgeExpiredOidcRows(): Promise<void> {
  await db
    .delete(oidcLoginRequests)
    .where(lte(oidcLoginRequests.expiresAt, sql`now()`));
  await db
    .delete(oidcAuthorizationCodes)
    .where(lte(oidcAuthorizationCodes.expiresAt, sql`now()`));
}

export type LoginRequestRow = typeof oidcLoginRequests.$inferSelect;

// Deleted on read: a state works once.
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

export const AUTHORIZATION_CODE_TTL_MS = 60 * 1000;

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

// Spent before the checks: a wrong verifier burns the code.
export async function consumeAuthorizationCode(input: {
  code: string;
  codeVerifier: string;
  redirectUri: string;
}): Promise<string | undefined> {
  const [row] = await db
    .update(oidcAuthorizationCodes)
    .set({ usedAt: sql`now()` })
    .where(
      and(
        eq(oidcAuthorizationCodes.codeHash, hashOpaqueToken(input.code)),
        isNull(oidcAuthorizationCodes.usedAt),
        gt(oidcAuthorizationCodes.expiresAt, sql`now()`),
      ),
    )
    .returning();
  if (!row) return undefined;
  if (row.redirectUri !== input.redirectUri) return undefined;
  if (!sameString(pkceChallenge(input.codeVerifier), row.codeChallenge)) {
    return undefined;
  }
  return row.userId;
}

function pkceChallenge(verifier: string): string {
  return createHash("sha256").update(verifier).digest("base64url");
}

function sameString(a: string, b: string): boolean {
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}
