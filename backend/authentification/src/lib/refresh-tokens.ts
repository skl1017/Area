import { and, eq, isNull, sql } from "drizzle-orm";
import { refreshTokens } from "../db/schema.js";
import { db } from "./drizzle.js";
import { log } from "./logger.js";
import { hashOpaqueToken } from "./opaque-token.js";
import { type TokenPair, issueTokenPair, type Executor } from "./tokens.js";

// Refresh tokens are single use: each refresh revokes the token sent and
// issues a new one in the same family (one family = one login). A token that
// comes back after its rotation was copied: the whole family is revoked, so
// both the thief and the user have to log in again.

function revokeFamily(executor: Executor, familyId: string) {
  return executor
    .update(refreshTokens)
    .set({ revokedAt: sql`now()` })
    .where(
      and(
        eq(refreshTokens.familyId, familyId),
        isNull(refreshTokens.revokedAt),
      ),
    );
}

// New token pair, or null when the token is unknown, expired, revoked or
// reused.
export async function rotateRefreshToken(
  token: string,
): Promise<TokenPair | null> {
  return db.transaction(async (tx) => {
    // The row lock makes two concurrent refreshes with the same token count
    // as a reuse: the second one sees it revoked.
    const [current] = await tx
      .select()
      .from(refreshTokens)
      .where(eq(refreshTokens.tokenHash, hashOpaqueToken(token)))
      .for("update");
    if (!current) return null;

    if (current.revokedAt !== null) {
      await revokeFamily(tx, current.familyId);
      log(
        "refresh token reused, family revoked",
        { userId: current.userId, familyId: current.familyId },
        "warn",
      );
      return null;
    }
    if (current.expiresAt.getTime() <= Date.now()) return null;

    await tx
      .update(refreshTokens)
      .set({ revokedAt: sql`now()` })
      .where(eq(refreshTokens.id, current.id));
    return issueTokenPair(current.userId, current.familyId, tx);
  });
}

// Ends the session of this token (its whole family). Unknown tokens are
// ignored: logout always succeeds.
export async function revokeRefreshToken(token: string): Promise<void> {
  const [current] = await db
    .select({ familyId: refreshTokens.familyId })
    .from(refreshTokens)
    .where(eq(refreshTokens.tokenHash, hashOpaqueToken(token)));
  if (current) await revokeFamily(db, current.familyId);
}
