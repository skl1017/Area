import { and, eq, sql } from "drizzle-orm";
import { accounts, users } from "../db/schema.js";
import { db } from "./drizzle.js";
import type { Locale } from "./mailer.js";
import type { OidcIdentity, OidcProviderName } from "./oidc.js";

// Users, their local credentials and their OIDC identities.

export type UserRow = typeof users.$inferSelect;
export type AccountRow = typeof accounts.$inferSelect;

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

// User already linked to this OIDC identity, if any.
export async function findUserIdByOidcIdentity(
  provider: OidcProviderName,
  subject: string,
): Promise<string | undefined> {
  const [row] = await db
    .select({ userId: accounts.userId })
    .from(accounts)
    .where(
      and(
        eq(accounts.provider, provider),
        eq(accounts.providerAccountId, subject),
      ),
    );
  return row?.userId;
}

// ── OIDC account linking ────────────────────────────────────────────────

export type OidcResolution =
  | { userId: string }
  | { error: "email_not_verified" | "account_link_required" };

// Finds, links or creates the AREA user of an OIDC identity:
//
// 1. identity already linked: that user, whatever its e-mail is now;
// 2. e-mail not verified by the provider: refused;
// 3. user with this e-mail, confirmed in AREA: the identity is linked to it,
//    unless it already has another identity of this provider;
// 4. user with this e-mail, not confirmed in AREA: refused, otherwise
//    whoever registered the address first, without proving it, would get
//    the account (pre-account takeover);
// 5. no user with this e-mail: a user is created, e-mail confirmed.
export async function resolveOidcUser(
  provider: OidcProviderName,
  identity: OidcIdentity,
): Promise<OidcResolution> {
  try {
    return await resolveOnce(provider, identity);
  } catch (err) {
    if (!isUniqueViolation(err, ...OIDC_UNIQUE_CONSTRAINTS)) throw err;
  }
  // A concurrent login of the same person created or linked first (double
  // click, two tabs): decide again, it now finds that row.
  return resolveOnce(provider, identity);
}

const OIDC_UNIQUE_CONSTRAINTS = [
  "users_email_lower_key",
  "accounts_provider_account_id_key",
  "accounts_user_id_provider_key",
];

async function resolveOnce(
  provider: OidcProviderName,
  identity: OidcIdentity,
): Promise<OidcResolution> {
  const linked = await findUserIdByOidcIdentity(provider, identity.subject);
  if (linked) return { userId: linked };

  if (!identity.emailVerified) return { error: "email_not_verified" };

  const account = {
    provider,
    providerAccountId: identity.subject,
    email: identity.email,
  };
  const user = await findUserByEmail(identity.email);
  if (user) {
    if (user.emailVerifiedAt === null) {
      return { error: "account_link_required" };
    }
    const [other] = await db
      .select({ id: accounts.id })
      .from(accounts)
      .where(
        and(eq(accounts.userId, user.id), eq(accounts.provider, provider)),
      );
    if (other) return { error: "account_link_required" };
    await db.insert(accounts).values({ ...account, userId: user.id });
    return { userId: user.id };
  }

  return db.transaction(async (tx) => {
    const [created] = await tx
      .insert(users)
      .values({ email: identity.email, emailVerifiedAt: new Date() })
      .returning({ id: users.id });
    if (!created) throw new Error("insert into users returned no row");
    await tx.insert(accounts).values({ ...account, userId: created.id });
    return { userId: created.id };
  });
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
function isUniqueViolation(err: unknown, ...constraints: string[]): boolean {
  for (let e: unknown = err; e instanceof Error; e = e.cause) {
    const fields = e as Error & {
      code?: unknown;
      constraint?: unknown;
      constraint_name?: unknown;
    };
    if (fields.code === "23505") {
      const name = fields.constraint_name ?? fields.constraint;
      return typeof name === "string" && constraints.includes(name);
    }
  }
  return false;
}
