import { and, eq, gt, isNull, sql } from "drizzle-orm";
import { emailVerificationTokens, users } from "../db/schema.js";
import { db } from "./drizzle.js";
import { log } from "./logger.js";
import { sendVerificationEmail, type Locale } from "./mailer.js";
import { hashOpaqueToken, newOpaqueToken } from "./opaque-token.js";

// E-mail confirmation tokens: valid 24 h, single use. A new token revokes
// the previous ones, so only the last e-mail sent works.

const TOKEN_TTL_MS = 24 * 60 * 60 * 1000;

// Returns the token to put in the e-mail; only its hash is stored.
export async function createVerificationToken(userId: string): Promise<string> {
  const { token, hash } = newOpaqueToken();
  await db.transaction(async (tx) => {
    await tx
      .update(emailVerificationTokens)
      .set({ usedAt: sql`now()` })
      .where(
        and(
          eq(emailVerificationTokens.userId, userId),
          isNull(emailVerificationTokens.usedAt),
        ),
      );
    await tx.insert(emailVerificationTokens).values({
      tokenHash: hash,
      userId,
      expiresAt: new Date(Date.now() + TOKEN_TTL_MS),
    });
  });
  return token;
}

// Marks the token used and the e-mail confirmed. False when the token is
// unknown, expired or already used. The update is atomic: two concurrent
// calls with the same token cannot both succeed.
export async function consumeVerificationToken(
  token: string,
): Promise<boolean> {
  return db.transaction(async (tx) => {
    const [row] = await tx
      .update(emailVerificationTokens)
      .set({ usedAt: sql`now()` })
      .where(
        and(
          eq(emailVerificationTokens.tokenHash, hashOpaqueToken(token)),
          isNull(emailVerificationTokens.usedAt),
          gt(emailVerificationTokens.expiresAt, sql`now()`),
        ),
      )
      .returning({ userId: emailVerificationTokens.userId });
    if (!row) return false;
    await tx
      .update(users)
      .set({ emailVerifiedAt: sql`coalesce(${users.emailVerifiedAt}, now())` })
      .where(eq(users.id, row.userId));
    return true;
  });
}

// A failed e-mail does not fail the request: the account exists and the user
// can ask for a new e-mail with /verify-email/resend.
export async function sendVerification(user: {
  id: string;
  email: string;
  locale: Locale;
}): Promise<void> {
  try {
    const token = await createVerificationToken(user.id);
    await sendVerificationEmail(user.email, user.locale, token);
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    log("verification e-mail failed", { userId: user.id, reason }, "error");
  }
}
