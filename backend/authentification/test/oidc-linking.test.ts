import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accounts, users } from "../src/db/schema.js";
import { resolveOidcUser } from "../src/lib/accounts.js";
import type { OidcIdentity } from "../src/lib/oidc.js";
import { db, resetDatabase } from "./db.js";
import { post, registerVerified } from "./helpers.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

const PASSWORD = "correct horse battery";
const ALICE: OidcIdentity = {
  subject: "google-alice",
  email: "alice@example.com",
  emailVerified: true,
};

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.spyOn(console, "log").mockImplementation(() => {});
  await resetDatabase();
});

async function googleAccounts() {
  return db.select().from(accounts).where(eq(accounts.provider, "google"));
}

async function userIdOf(email: string): Promise<string> {
  const [user] = await db.select().from(users).where(eq(users.email, email));
  if (!user) throw new Error(`no user ${email}`);
  return user.id;
}

describe("resolveOidcUser", () => {
  it("1. logs in a linked identity, even after an e-mail change", async () => {
    const first = await resolveOidcUser("google", ALICE);
    const again = await resolveOidcUser("google", {
      ...ALICE,
      email: "alice@new.example",
      emailVerified: false,
    });
    expect(again).toEqual(first);
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("2. refuses an e-mail the provider has not verified", async () => {
    const res = await resolveOidcUser("google", {
      ...ALICE,
      emailVerified: false,
    });
    expect(res).toEqual({ error: "email_not_verified" });
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it("3. links the identity to the confirmed local account", async () => {
    await registerVerified("Alice@Example.com", PASSWORD);
    const userId = await userIdOf("Alice@Example.com");

    expect(await resolveOidcUser("google", ALICE)).toEqual({ userId });
    expect(await googleAccounts()).toMatchObject([
      { userId, providerAccountId: "google-alice", email: "alice@example.com" },
    ]);
    // The password still works.
    const login = await post("/login", {
      email: "alice@example.com",
      password: PASSWORD,
    });
    expect(login.status).toBe(200);
  });

  it("3. refuses a second identity of the same provider", async () => {
    await registerVerified("alice@example.com", PASSWORD);
    await resolveOidcUser("google", ALICE);

    const other = await resolveOidcUser("google", {
      ...ALICE,
      subject: "google-other",
    });
    expect(other).toEqual({ error: "account_link_required" });
    expect(await googleAccounts()).toHaveLength(1);
  });

  it("4. refuses to link an account whose e-mail is not confirmed", async () => {
    // Registered by someone who never proved owning the address.
    await post("/register", { email: "alice@example.com", password: PASSWORD });

    const res = await resolveOidcUser("google", ALICE);
    expect(res).toEqual({ error: "account_link_required" });
    expect(await googleAccounts()).toHaveLength(0);
  });

  it("5. creates a user with a confirmed e-mail", async () => {
    const res = await resolveOidcUser("google", ALICE);

    const [user] = await db.select().from(users);
    expect(res).toEqual({ userId: user?.id });
    expect(user).toMatchObject({ email: "alice@example.com", locale: "fr" });
    expect(user?.emailVerifiedAt).toBeInstanceOf(Date);
    expect(await googleAccounts()).toMatchObject([
      { userId: user?.id, providerAccountId: "google-alice" },
    ]);
    // No local account: no password to log in with.
    const local = await db
      .select()
      .from(accounts)
      .where(eq(accounts.provider, "local"));
    expect(local).toHaveLength(0);
  });

  it("resolves concurrent first logins to a single user", async () => {
    const results = await Promise.all([
      resolveOidcUser("google", ALICE),
      resolveOidcUser("google", ALICE),
      resolveOidcUser("google", ALICE),
    ]);
    const [user] = await db.select().from(users);
    expect(results).toEqual([
      { userId: user?.id },
      { userId: user?.id },
      { userId: user?.id },
    ]);
    expect(await db.select().from(users)).toHaveLength(1);
    expect(await googleAccounts()).toHaveLength(1);
  });
});
