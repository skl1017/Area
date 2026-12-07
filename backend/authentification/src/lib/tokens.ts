import { SignJWT } from "jose";
import { db } from "./drizzle.js";
import { PUBLIC_ORIGIN } from "./env.js";
import { newOpaqueToken } from "./opaque-token.js";
import { signingKey, signingKid } from "./signing-key.js";
import { uuidv7 } from "./uuid.js";
import { refreshTokens } from "../db/schema.js";

export const ACCESS_TOKEN_TTL_S = 15 * 60;
export const REFRESH_TOKEN_TTL_S = 30 * 24 * 60 * 60;
export const ACCESS_TOKEN_AUDIENCE = "area-api";

export type TokenPair = {
  accessToken: string;
  tokenType: "Bearer";
  expiresIn: number;
  refreshToken: string;
  refreshExpiresIn: number;
};

export function signAccessToken(userId: string): Promise<string> {
  return new SignJWT({})
    .setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: signingKid })
    .setIssuer(PUBLIC_ORIGIN)
    .setSubject(userId)
    .setAudience(ACCESS_TOKEN_AUDIENCE)
    .setJti(uuidv7())
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_S}s`)
    .sign(signingKey);
}

// Opens a new session: a new refresh token family.
export async function issueTokenPair(userId: string): Promise<TokenPair> {
  const refresh = newOpaqueToken();
  await db.insert(refreshTokens).values({
    userId,
    tokenHash: refresh.hash,
    familyId: uuidv7(),
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_S * 1000),
  });
  return {
    accessToken: await signAccessToken(userId),
    tokenType: "Bearer",
    expiresIn: ACCESS_TOKEN_TTL_S,
    refreshToken: refresh.token,
    refreshExpiresIn: REFRESH_TOKEN_TTL_S,
  };
}
