import { eq } from "drizzle-orm";
import { db } from "./drizzle.js";
import { uuidv7 } from "./uuid.js";
import { outbox, users } from "../db/schema.js";

// A deletion needs a login this recent: a stolen or forgotten session cannot
// delete the account on its own.
export const RECENT_LOGIN_S = 5 * 60;

export const EVENTS_EXCHANGE = "area.events";
export const USER_DELETED = "user.deleted";

// Deletes the user (accounts, sessions and tokens follow by cascade) and
// writes `user.deleted` in the same transaction, so that every other service
// purges its data too (doc/api/v0/user.asyncapi.yaml). False: unknown user.
export async function deleteAccount(userId: string): Promise<boolean> {
  return db.transaction(async (tx) => {
    const deleted = await tx
      .delete(users)
      .where(eq(users.id, userId))
      .returning({ id: users.id });
    if (deleted.length === 0) return false;

    const now = new Date().toISOString();
    await tx.insert(outbox).values({
      exchange: EVENTS_EXCHANGE,
      routingKey: USER_DELETED,
      payload: {
        messageId: uuidv7(),
        type: USER_DELETED,
        schemaVersion: 1,
        occurredAt: now,
        attempt: 1,
        data: { userId, deletedAt: now },
      },
    });
    return true;
  });
}
