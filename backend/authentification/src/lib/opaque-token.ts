import { createHash, randomBytes } from "node:crypto";

// Opaque tokens (refresh tokens, e-mail confirmation tokens): 256 random bits
// in base64url. Only their SHA-256 is stored, so a database leak gives no
// usable token. A fast hash is enough: the token has full entropy.

export type OpaqueToken = { token: string; hash: string };

export function hashOpaqueToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function newOpaqueToken(): OpaqueToken {
  const token = randomBytes(32).toString("base64url");
  return { token, hash: hashOpaqueToken(token) };
}
