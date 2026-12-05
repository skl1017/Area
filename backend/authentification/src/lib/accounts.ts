import { and, eq, sql } from "drizzle-orm";
import { accounts, users } from "../db/schema.js";
import { db } from "./drizzle.js";
import type { Locale } from "./mailer.js";

// Users and their local credentials. OIDC identities are linked by T041.

type UserRow = typeof users.$inferSelect;
type AccountRow = typeof accounts.$inferSelect;

export type UserView = {
  id: string;
  email: string;
  emailVerified: boolean;
  locale: Locale;
  identities: { provider: string; email: string; linkedAt: string }[];
  createdAt: string;
};

export function toUserView(
  user: UserRow,
  userAccounts: AccountRow[],
): UserView {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    locale: user.locale,
    identities: userAccounts
      .filter((a) => a.provider !== "local")
      .map((a) => ({
        provider: a.provider,
        email: a.email ?? "",
        linkedAt: a.createdAt.toISOString(),
      })),
    createdAt: user.createdAt.toISOString(),
  };
}

// E-mails are stored as typed and unique without regard to case
// (index users_email_lower_key).
const sameEmail = (email: string) =>
  sql`lower(${users.email}) = lower(${email})`;

export async function findUserByEmail(
  email: string,
): Promise<UserRow | undefined> {
  const [user] = await db.select().from(users).where(sameEmail(email));
  return user;
}

export type LocalCredentials = { user: UserRow; passwordHash: string };

export async function findLocalCredentials(
  email: string,
): Promise<LocalCredentials | undefined> {
  const [row] = await db
    .select({ user: users, passwordHash: accounts.passwordHash })
    .from(users)
    .innerJoin(
      accounts,
      and(eq(accounts.userId, users.id), eq(accounts.provider, "local")),
    )
    .where(sameEmail(email));
  if (!row?.passwordHash) return undefined;
  return { user: row.user, passwordHash: row.passwordHash };
}

// Creates a user and its local account, or returns null when the e-mail is
// already used, by a local account or by an OIDC one.
export async function createLocalUser(input: {
  email: string;
  passwordHash: string;
  locale: Locale | undefined;
}): Promise<UserRow | null> {
  try {
    return await db.transaction(async (tx) => {
      const [user] = await tx
        .insert(users)
        .values({ email: input.email, locale: input.locale })
        .returning();
      if (!user) throw new Error("insert into users returned no row");
      await tx.insert(accounts).values({
        userId: user.id,
        provider: "local",
        passwordHash: input.passwordHash,
      });
      return user;
    });
  } catch (err) {
    if (isUniqueViolation(err, "users_email_lower_key")) return null;
    throw err;
  }
}

// Drizzle wraps driver errors in DrizzleQueryError; the Postgres error
// (code 23505) is its cause. postgres-js names the constraint
// `constraint_name`, PGlite (tests) `constraint`.
function isUniqueViolation(err: unknown, constraint: string): boolean {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    const fields = e as Error & {
      code?: unknown;
      constraint?: unknown;
      constraint_name?: unknown;
    };
    if (fields.code === "23505") {
      return (fields.constraint_name ?? fields.constraint) === constraint;
    }
  }
  return false;
}
