import { createHash, createPublicKey } from "node:crypto";
import { jwtVerify } from "jose";
import { randomPKCECodeVerifier } from "openid-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import {
  oidcAuthorizationCodes,
  refreshTokens,
  users,
} from "../src/db/schema.js";
import { hashOpaqueToken } from "../src/lib/opaque-token.js";
import { signingKey } from "../src/lib/signing-key.js";
import { db, resetDatabase } from "./db.js";
import { FakeOidcProvider, type FakeUser } from "./fake-oidc.js";
import { BASE, post } from "./helpers.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

const WEB_CALLBACK = "http://localhost:8081/auth/callback";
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

type ClientLogin = { code: string; codeVerifier: string; redirectUri: string };

// What the web or mobile client does up to its callback page: its own PKCE
// pair, start, login at the provider, callback. Returns what it then sends
// to POST /oidc/token.
async function loginAsClient(
  user: FakeUser,
  redirectUri = WEB_CALLBACK,
): Promise<ClientLogin> {
  const codeVerifier = randomPKCECodeVerifier();
  const start = await app.request(
    `${BASE}/oidc/google/start?${new URLSearchParams({
      redirectUri,
      state: "client-state-0123456789",
      codeChallenge: createHash("sha256")
        .update(codeVerifier)
        .digest("base64url"),
      codeChallengeMethod: "S256",
    })}`,
  );
  const providerQuery = fake.login(
    new URL(start.headers.get("Location") ?? ""),
    user,
  );
  const callback = await app.request(
    `${BASE}/oidc/google/callback?${providerQuery}`,
  );
  const back = new URL(callback.headers.get("Location") ?? "");
  const code = back.searchParams.get("code");
  if (!code) throw new Error(`no code: ${back.href}`);
  return { code, codeVerifier, redirectUri };
}

function exchange(body: unknown): Promise<Response> {
  return post("/oidc/token", body);
}

async function expectInvalidGrant(res: Response): Promise<void> {
  expect(res.status).toBe(400);
  expect(res.headers.get("Content-Type")).toBe("application/problem+json");
  expect(await res.json()).toMatchObject({ code: "INVALID_GRANT" });
}

describe("POST /oidc/token", () => {
  it("exchanges the code for a token pair of the user", async () => {
    const login = await loginAsClient(ALICE);

    const res = await exchange(login);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const pair = await res.json();
    expect(pair).toEqual({
      accessToken: expect.any(String),
      tokenType: "Bearer",
      expiresIn: 900,
      refreshToken: expect.any(String),
      refreshExpiresIn: 2592000,
    });

    const [user] = await db.select().from(users);
    const { payload } = await jwtVerify(
      pair.accessToken,
      createPublicKey(signingKey),
      { issuer: "http://localhost:8080", audience: "area-api" },
    );
    expect(payload.sub).toBe(user?.id);
    const [stored] = await db.select().from(refreshTokens);
    expect(stored).toMatchObject({
      userId: user?.id,
      tokenHash: hashOpaqueToken(pair.refreshToken),
    });
  });

  it("works for the mobile deep link", async () => {
    const login = await loginAsClient(ALICE, "area://auth/callback");
    expect((await exchange(login)).status).toBe(200);
  });

  it("refuses a code used twice", async () => {
    const login = await loginAsClient(ALICE);
    expect((await exchange(login)).status).toBe(200);
    await expectInvalidGrant(await exchange(login));
    expect(await db.select().from(refreshTokens)).toHaveLength(1);
  });

  it("refuses a wrong verifier and burns the code", async () => {
    const login = await loginAsClient(ALICE);
    await expectInvalidGrant(
      await exchange({ ...login, codeVerifier: randomPKCECodeVerifier() }),
    );
    // Even the right verifier no longer works.
    await expectInvalidGrant(await exchange(login));
    expect(await db.select().from(refreshTokens)).toHaveLength(0);
  });

  it("refuses another redirect URI", async () => {
    const login = await loginAsClient(ALICE);
    await expectInvalidGrant(
      await exchange({ ...login, redirectUri: "area://auth/callback" }),
    );
  });

  it("refuses an expired code", async () => {
    const login = await loginAsClient(ALICE);
    await db
      .update(oidcAuthorizationCodes)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    await expectInvalidGrant(await exchange(login));
  });

  it("refuses an unknown code", async () => {
    const login = await loginAsClient(ALICE);
    await expectInvalidGrant(
      await exchange({ ...login, code: "not-a-code-we-issued" }),
    );
  });

  it.each<[string, Record<string, unknown>]>([
    ["a missing field", { code: "x", redirectUri: WEB_CALLBACK }],
    [
      "a malformed verifier",
      { code: "x", codeVerifier: "short", redirectUri: WEB_CALLBACK },
    ],
    [
      "an unknown field",
      {
        code: "x",
        codeVerifier: randomPKCECodeVerifier(),
        redirectUri: WEB_CALLBACK,
        extra: 1,
      },
    ],
  ])("answers 422 for %s", async (_, body) => {
    const res = await exchange(body);
    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });
});
