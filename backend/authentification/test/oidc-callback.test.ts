import { createHash } from "node:crypto";
import { eq, sql } from "drizzle-orm";
import { randomPKCECodeVerifier } from "openid-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import {
  accounts,
  oidcAuthorizationCodes,
  oidcLoginRequests,
  users,
} from "../src/db/schema.js";
import { db, resetDatabase } from "./db.js";
import { FakeOidcProvider, type FakeUser } from "./fake-oidc.js";
import { BASE } from "./helpers.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

const WEB_CALLBACK = "http://localhost:8081/auth/callback";
const CLIENT_STATE = "client-state-0123456789";
const CLIENT_CHALLENGE = createHash("sha256")
  .update(randomPKCECodeVerifier())
  .digest("base64url");
const ALICE: FakeUser = {
  sub: "google-alice",
  email: "alice@example.com",
  email_verified: true,
};

let fake: FakeOidcProvider;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  fake = await FakeOidcProvider.create();
  fake.install();
  await resetDatabase();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

// An AREA user already linked to this Google identity.
async function linkedUser(user: FakeUser): Promise<string> {
  const [row] = await db
    .insert(users)
    .values({ email: user.email ?? "", emailVerifiedAt: new Date() })
    .returning();
  if (!row) throw new Error("no user inserted");
  await db.insert(accounts).values({
    userId: row.id,
    provider: "google",
    providerAccountId: user.sub,
    email: user.email ?? "",
  });
  return row.id;
}

// Start route, then the user's login at the provider: returns the query the
// provider sends to the callback.
async function startAndLogin(
  user: FakeUser,
  redirectUri = WEB_CALLBACK,
): Promise<URLSearchParams> {
  const params = new URLSearchParams({
    redirectUri,
    state: CLIENT_STATE,
    codeChallenge: CLIENT_CHALLENGE,
    codeChallengeMethod: "S256",
  });
  const res = await app.request(`${BASE}/oidc/google/start?${params}`);
  expect(res.status).toBe(302);
  return fake.login(new URL(res.headers.get("Location") ?? ""), user);
}

function callback(query: URLSearchParams): Promise<Response> {
  return Promise.resolve(
    app.request(`${BASE}/oidc/google/callback?${query.toString()}`),
  );
}

// The client's redirect URI the callback sent the user back to.
function redirectedTo(res: Response): URL {
  expect(res.status).toBe(302);
  return new URL(res.headers.get("Location") ?? "");
}

describe("GET /oidc/{provider}/callback", () => {
  it("logs in a linked identity and hands an AREA code to the client", async () => {
    const userId = await linkedUser(ALICE);
    const res = await callback(await startAndLogin(ALICE));

    const to = redirectedTo(res);
    expect(`${to.origin}${to.pathname}`).toBe(WEB_CALLBACK);
    expect(to.searchParams.get("state")).toBe(CLIENT_STATE);
    expect(to.searchParams.has("error")).toBe(false);
    const code = to.searchParams.get("code") ?? "";
    expect(code).toMatch(/^[A-Za-z0-9_-]{43}$/);

    // Only the hash is stored, bound to the client's challenge and URI.
    const rows = await db.select().from(oidcAuthorizationCodes);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      codeHash: createHash("sha256").update(code).digest("hex"),
      userId,
      redirectUri: WEB_CALLBACK,
      codeChallenge: CLIENT_CHALLENGE,
      usedAt: null,
    });
    const ttl = (rows[0]?.expiresAt.getTime() ?? 0) - Date.now();
    expect(ttl).toBeGreaterThan(50 * 1000);
    expect(ttl).toBeLessThanOrEqual(60 * 1000);

    // The login request is consumed.
    expect(await db.select().from(oidcLoginRequests)).toHaveLength(0);
  });

  it("redirects to the mobile deep link", async () => {
    await linkedUser(ALICE);
    const res = await callback(
      await startAndLogin(ALICE, "area://auth/callback"),
    );
    const to = redirectedTo(res);
    expect(to.protocol).toBe("area:");
    expect(to.searchParams.has("code")).toBe(true);
  });

  it("refuses a state used twice, without redirect", async () => {
    await linkedUser(ALICE);
    const query = await startAndLogin(ALICE);
    expect((await callback(query)).status).toBe(302);

    const replay = await callback(query);
    expect(replay.status).toBe(400);
    expect(await replay.json()).toMatchObject({ code: "INVALID_STATE" });
  });

  it("refuses an unknown state", async () => {
    const res = await callback(
      new URLSearchParams({ code: "x", state: "unknown-state" }),
    );
    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_STATE" });
  });

  it("refuses an expired state and deletes it", async () => {
    const query = await startAndLogin(ALICE);
    await db
      .update(oidcLoginRequests)
      .set({ expiresAt: new Date(Date.now() - 1000) });

    const res = await callback(query);
    expect(res.status).toBe(400);
    expect(await db.select().from(oidcLoginRequests)).toHaveLength(0);
  });

  it("refuses a missing state", async () => {
    const res = await callback(new URLSearchParams({ code: "x" }));
    expect(res.status).toBe(422);
  });

  it("sends access_denied when the user refuses at the provider", async () => {
    const query = await startAndLogin(ALICE);
    const refused = new URLSearchParams({
      error: "access_denied",
      state: query.get("state") ?? "",
    });
    const to = redirectedTo(await callback(refused));
    expect(Object.fromEntries(to.searchParams)).toEqual({
      error: "access_denied",
      state: CLIENT_STATE,
    });
  });

  it("sends server_error on another provider error", async () => {
    const query = await startAndLogin(ALICE);
    const failed = new URLSearchParams({
      error: "temporarily_unavailable",
      state: query.get("state") ?? "",
    });
    const to = redirectedTo(await callback(failed));
    expect(to.searchParams.get("error")).toBe("server_error");
  });

  it("sends server_error when the ID token fails a check", async () => {
    await linkedUser(ALICE);
    const query = await startAndLogin(ALICE);
    fake.overrides = { nonce: "replayed-nonce" };

    const to = redirectedTo(await callback(query));
    expect(Object.fromEntries(to.searchParams)).toEqual({
      error: "server_error",
      state: CLIENT_STATE,
    });
    expect(await db.select().from(oidcAuthorizationCodes)).toHaveLength(0);
  });

  it("sends server_error when the database fails after the exchange", async () => {
    await linkedUser(ALICE);
    const query = await startAndLogin(ALICE);
    await db.execute(
      sql`alter table oidc_authorization_codes rename to codes_unavailable`,
    );
    try {
      const to = redirectedTo(await callback(query));
      expect(Object.fromEntries(to.searchParams)).toEqual({
        error: "server_error",
        state: CLIENT_STATE,
      });
    } finally {
      await db.execute(
        sql`alter table codes_unavailable rename to oidc_authorization_codes`,
      );
    }
  });

  it("sends server_error when the provider code is missing", async () => {
    const query = await startAndLogin(ALICE);
    query.delete("code");
    const to = redirectedTo(await callback(query));
    expect(to.searchParams.get("error")).toBe("server_error");
  });

  it("creates the account of a new identity and logs it in", async () => {
    const to = redirectedTo(await callback(await startAndLogin(ALICE)));
    expect(to.searchParams.has("code")).toBe(true);
    const [user] = await db.select().from(users);
    expect(user?.email).toBe("alice@example.com");
    expect(user?.emailVerifiedAt).not.toBeNull();
  });

  it("sends the refusal of the linking rule to the client", async () => {
    const to = redirectedTo(
      await callback(await startAndLogin({ ...ALICE, email_verified: false })),
    );
    expect(Object.fromEntries(to.searchParams)).toEqual({
      error: "email_not_verified",
      state: CLIENT_STATE,
    });
    expect(await db.select().from(oidcAuthorizationCodes)).toHaveLength(0);
  });

  it("does not log in the user of another Google identity", async () => {
    const userId = await linkedUser(ALICE);
    const bob: FakeUser = { ...ALICE, sub: "google-bob" };
    const to = redirectedTo(await callback(await startAndLogin(bob)));
    expect(to.searchParams.get("error")).toBe("account_link_required");
    const [row] = await db
      .select()
      .from(accounts)
      .where(eq(accounts.userId, userId));
    expect(row?.providerAccountId).toBe("google-alice");
  });
});
