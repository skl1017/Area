import { createPublicKey } from "node:crypto";
import { jwtVerify } from "jose";
import { PUBLIC_ORIGIN } from "./env.js";
import { signingKey } from "./signing-key.js";
import { ACCESS_TOKEN_AUDIENCE } from "./tokens.js";

const publicKey = createPublicKey(signingKey);

export type AccessTokenClaims = {
  userId: string;
  // Seconds since the epoch.
  issuedAt: number;
};

// Verifies a user access token from an Authorization header ("Bearer <jwt>")
// against the active signing key. Null: missing or invalid token.
export async function verifyAccessToken(
  authorization: string | undefined,
): Promise<AccessTokenClaims | null> {
  const match = authorization?.match(/^Bearer ([^\s]+)$/i);
  if (!match?.[1]) return null;
  try {
    const { payload } = await jwtVerify(match[1], publicKey, {
      algorithms: ["EdDSA"],
      issuer: PUBLIC_ORIGIN,
      audience: ACCESS_TOKEN_AUDIENCE,
      requiredClaims: ["sub", "iat", "exp"],
    });
    if (!payload.sub || payload.iat === undefined) return null;
    return { userId: payload.sub, issuedAt: payload.iat };
  } catch {
    return null;
  }
}
