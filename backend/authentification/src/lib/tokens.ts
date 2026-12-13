import { eq } from "drizzle-orm";
import { SignJWT } from "jose";
import { db } from "./drizzle.js";
import { PUBLIC_ORIGIN } from "./env.js";
import { newOpaqueToken } from "./opaque-token.js";
import { signingKey, signingKid } from "./signing-key.js";
import { uuidv7 } from "./uuid.js";
import { refreshTokens, users } from "../db/schema.js";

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

type UserRole = (typeof users.$inferSelect)["role"];

// `role` lets services grant admin rights (run-service reads every run).
export function signAccessToken(
  userId: string,
  role: UserRole,
): Promise<string> {
  return new SignJWT({ role })
    .setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: signingKid })
    .setIssuer(PUBLIC_ORIGIN)
    .setSubject(userId)
    .setAudience(ACCESS_TOKEN_AUDIENCE)
    .setJti(uuidv7())
    .setIssuedAt()
    .setExpirationTime(`${ACCESS_TOKEN_TTL_S}s`)
    .sign(signingKey);
}

export const SERVICE_TOKEN_TTL_S = 5 * 60;

// Token of an AREA service calling another one (client_credentials): no user,
// `sub` is `svc:<client id>`, `aud` the target service, `scope` what it may do
// there. Signed with the same key, so services verify it with the same JWKS.
export function signServiceToken(
  clientId: string,
  audience: string,
  scopes: readonly string[],
): Promise<string> {
  return new SignJWT({ scope: scopes.join(" ") })
    .setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: signingKid })
    .setIssuer(PUBLIC_ORIGIN)
    .setSubject(`svc:${clientId}`)
    .setAudience(audience)
    .setJti(uuidv7())
    .setIssuedAt()
    .setExpirationTime(`${SERVICE_TOKEN_TTL_S}s`)
    .sign(signingKey);
}

// Read on every issue, so a role change applies from the next token on.
async function roleOf(userId: string): Promise<UserRole> {
  const [user] = await db
    .select({ role: users.role })
    .from(users)
    .where(eq(users.id, userId));
  if (!user) throw new Error(`unknown user ${userId}`);
  return user.role;
}

// Opens a new session: a new refresh token family.
export async function issueTokenPair(userId: string): Promise<TokenPair> {
  const role = await roleOf(userId);
  const refresh = newOpaqueToken();
  await db.insert(refreshTokens).values({
    userId,
    tokenHash: refresh.hash,
    familyId: uuidv7(),
    expiresAt: new Date(Date.now() + REFRESH_TOKEN_TTL_S * 1000),
  });
  return {
    accessToken: await signAccessToken(userId, role),
    tokenType: "Bearer",
    expiresIn: ACCESS_TOKEN_TTL_S,
    refreshToken: refresh.token,
    refreshExpiresIn: REFRESH_TOKEN_TTL_S,
  };
}
