import { createHash } from "node:crypto";
import { randomPKCECodeVerifier } from "openid-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  oidcAuthorizationCodes,
  oidcLoginRequests,
  users,
} from "../src/db/schema.js";
import { app } from "../src/app.js";
import { db, resetDatabase } from "./db.js";
import { FAKE_CLIENT_ID, FakeOidcProvider } from "./fake-oidc.js";
import { BASE } from "./helpers.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

const WEB_CALLBACK = "http://localhost:8081/auth/callback";
const CLIENT_STATE = "client-state-0123456789";
const CLIENT_CHALLENGE = createHash("sha256")
  .update(randomPKCECodeVerifier())
  .digest("base64url");

let fake: FakeOidcProvider;

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  fake = await FakeOidcProvider.create();
  fake.install();
  await resetDatabase();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

function startUrl(query: Record<string, string>, provider = "google"): string {
  const params = new URLSearchParams({
    redirectUri: WEB_CALLBACK,
    state: CLIENT_STATE,
    codeChallenge: CLIENT_CHALLENGE,
    codeChallengeMethod: "S256",
    ...query,
  });
  return `${BASE}/oidc/${provider}/start?${params.toString()}`;
}

function start(
  query: Record<string, string>,
  provider = "google",
): Promise<Response> {
  return Promise.resolve(app.request(startUrl(query, provider)));
}

// A fresh app that reads the stubbed environment again. The mock of
// drizzle.js survives resetModules: it keeps using the `db` above.
async function reloadApp(): Promise<typeof app> {
  vi.resetModules();
  return (await import("../src/app.js")).app;
}

describe("GET /oidc/{provider}/start", () => {
  it("stores the request and redirects to the provider", async () => {
    const res = await start({});

    expect(res.status).toBe(302);
    const location = new URL(res.headers.get("Location") ?? "");
    expect(`${location.origin}${location.pathname}`).toBe(
      "https://accounts.google.com/authorize",
    );
    const p = location.searchParams;
    expect(p.get("client_id")).toBe(FAKE_CLIENT_ID);
    expect(p.get("redirect_uri")).toBe(
      "http://localhost:8080/api/v1/auth/oidc/google/callback",
    );

    const rows = await db.select().from(oidcLoginRequests);
    expect(rows).toHaveLength(1);
    const row = rows[0];
    // auth-service's own values are the ones sent to the provider…
    expect(p.get("state")).toBe(row?.state);
    expect(p.get("nonce")).toBe(row?.nonce);
    expect(p.get("code_challenge")).toBe(
      createHash("sha256")
        .update(row?.codeVerifier ?? "")
        .digest("base64url"),
    );
    // …never the client's, which are kept for the end of the flow.
    expect(row).toMatchObject({
      provider: "google",
      clientRedirectUri: WEB_CALLBACK,
      clientState: CLIENT_STATE,
      clientCodeChallenge: CLIENT_CHALLENGE,
    });
    expect(row?.state).not.toBe(CLIENT_STATE);
    const ttl = (row?.expiresAt.getTime() ?? 0) - Date.now();
    expect(ttl).toBeGreaterThan(9 * 60 * 1000);
    expect(ttl).toBeLessThanOrEqual(10 * 60 * 1000);
  });

  it("cleans up expired requests and codes, and keeps the others", async () => {
    const past = new Date(Date.now() - 1000);
    const future = new Date(Date.now() + 60_000);
    const request = {
      provider: "google" as const,
      nonce: "n",
      codeVerifier: "v",
      clientRedirectUri: WEB_CALLBACK,
      clientState: CLIENT_STATE,
      clientCodeChallenge: CLIENT_CHALLENGE,
    };
    await db.insert(oidcLoginRequests).values([
      { ...request, state: "expired", expiresAt: past },
      { ...request, state: "pending", expiresAt: future },
    ]);
    const [user] = await db
      .insert(users)
      .values({ email: "alice@example.com" })
      .returning();
    const code = {
      userId: user?.id ?? "",
      redirectUri: WEB_CALLBACK,
      codeChallenge: CLIENT_CHALLENGE,
    };
    await db.insert(oidcAuthorizationCodes).values([
      { ...code, codeHash: "expired", expiresAt: past },
      { ...code, codeHash: "used", expiresAt: future, usedAt: new Date() },
      { ...code, codeHash: "fresh", expiresAt: future },
    ]);

    expect((await start({})).status).toBe(302);

    const states = (await db.select().from(oidcLoginRequests)).map(
      (r) => r.state,
    );
    expect(states).toHaveLength(2);
    expect(states).toContain("pending");
    expect(states).not.toContain("expired");
    const codes = (await db.select().from(oidcAuthorizationCodes)).map(
      (r) => r.codeHash,
    );
    expect(codes.sort()).toEqual(["fresh", "used"]);
  });

  it("accepts the mobile deep link", async () => {
    const res = await start({ redirectUri: "area://auth/callback" });
    expect(res.status).toBe(302);
  });

  it("draws new values on every start", async () => {
    await start({});
    await start({});
    const rows = await db.select().from(oidcLoginRequests);
    expect(new Set(rows.map((r) => r.state)).size).toBe(2);
    expect(new Set(rows.map((r) => r.codeVerifier)).size).toBe(2);
  });

  it.each([
    "http://evil.example/auth/callback",
    "http://localhost:8081/auth/callback/extra",
    "http://localhost:8081/auth/callback?next=x",
  ])("refuses the redirect URI %s", async (redirectUri) => {
    const res = await start({ redirectUri });
    expect(res.status).toBe(422);
    expect(res.headers.get("Content-Type")).toBe("application/problem+json");
    expect(await res.json()).toMatchObject({
      code: "REDIRECT_URI_NOT_ALLOWED",
    });
    expect(await db.select().from(oidcLoginRequests)).toHaveLength(0);
  });

  it.each<[string, Record<string, string>]>([
    ["a short state", { state: "short" }],
    ["a malformed challenge", { codeChallenge: "not-base64url!" }],
    ["the plain method", { codeChallengeMethod: "plain" }],
  ])("refuses %s", async (_, query) => {
    const res = await start(query);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("refuses an unknown provider", async () => {
    const res = await start({}, "github");
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("answers 503 and stores nothing when the provider is unreachable", async () => {
    vi.stubGlobal("fetch", () => Promise.reject(new Error("network down")));
    const fresh = await reloadApp();
    const res = await fresh.request(startUrl({}));
    expect(res.status).toBe(503);
    expect(await res.json()).toMatchObject({ code: "PROVIDER_UNAVAILABLE" });
    expect(await db.select().from(oidcLoginRequests)).toHaveLength(0);
  });

  it("answers 404 when the provider is not configured", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    const fresh = await reloadApp();
    const res = await fresh.request(startUrl({}));
    expect(res.status).toBe(404);
    expect(await res.json()).toMatchObject({ code: "PROVIDER_NOT_CONFIGURED" });
  });
});
