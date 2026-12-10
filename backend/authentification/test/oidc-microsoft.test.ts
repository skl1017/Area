import { createHash } from "node:crypto";
import { eq } from "drizzle-orm";
import {
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
} from "openid-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import { accounts, users } from "../src/db/schema.js";
import { oidcProvider, type OidcProvider } from "../src/lib/oidc.js";
import { db, resetDatabase } from "./db.js";
import {
  FAKE_GOOGLE,
  FAKE_MICROSOFT,
  FakeOidcProvider,
  type FakeUser,
} from "./fake-oidc.js";
import { BASE, post } from "./helpers.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

const CONSUMERS = "9188040d-6c67-4c5b-b112-36a304b66dad";
const CONTOSO = "72f988bf-86f1-41af-91ab-2d7cd011db47";
const WEB_CALLBACK = "http://localhost:8081/auth/callback";

// Personal Microsoft account: e-mail verified by Microsoft.
const PERSONAL: FakeUser = {
  sub: "ms-alice",
  email: "alice@example.com",
  claims: { tid: CONSUMERS },
};
// Work account whose tenant proved it owns the e-mail domain.
const WORK_VERIFIED: FakeUser = {
  sub: "ms-bob",
  email: "bob@contoso.com",
  claims: { tid: CONTOSO, xms_edov: true },
};
// Work account with an e-mail its tenant admin may have typed in.
const WORK_UNVERIFIED: FakeUser = {
  sub: "ms-eve",
  email: "victim@example.com",
  claims: { tid: CONTOSO },
};

let fake: FakeOidcProvider;

function microsoft(): OidcProvider {
  const provider = oidcProvider("microsoft");
  if (!provider)
    throw new Error("Microsoft is not configured in vitest.config");
  return provider;
}

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  fake = await FakeOidcProvider.create(FAKE_MICROSOFT);
  fake.install();
  await resetDatabase();
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

async function exchangeAs(user: FakeUser) {
  const state = randomState();
  const nonce = randomNonce();
  const codeVerifier = randomPKCECodeVerifier();
  const url = await microsoft().authorizationUrl({
    state,
    nonce,
    codeVerifier,
  });
  return microsoft().exchange({
    callbackParams: fake.login(url, user),
    state,
    nonce,
    codeVerifier,
  });
}

// The whole flow as a client: start, login, callback, token. Returns the
// client's redirect after the callback and, when it got a code, the token
// response.
async function clientLogin(
  provider: "google" | "microsoft",
  user: FakeUser,
): Promise<{ back: URL; token?: Response }> {
  const codeVerifier = randomPKCECodeVerifier();
  const start = await app.request(
    `${BASE}/oidc/${provider}/start?${new URLSearchParams({
      redirectUri: WEB_CALLBACK,
      state: "client-state-0123456789",
      codeChallenge: createHash("sha256")
        .update(codeVerifier)
        .digest("base64url"),
      codeChallengeMethod: "S256",
    })}`,
  );
  expect(start.status).toBe(302);
  const query = fake.login(new URL(start.headers.get("Location") ?? ""), user);
  const callback = await app.request(
    `${BASE}/oidc/${provider}/callback?${query}`,
  );
  const back = new URL(callback.headers.get("Location") ?? "");
  const code = back.searchParams.get("code");
  if (!code) return { back };
  const token = await post("/oidc/token", {
    code,
    codeVerifier,
    redirectUri: WEB_CALLBACK,
  });
  return { back, token };
}

describe("Microsoft OIDC provider", () => {
  it("uses the multi-tenant endpoint and its own callback", async () => {
    const url = await microsoft().authorizationUrl({
      state: "s",
      nonce: "n",
      codeVerifier: randomPKCECodeVerifier(),
    });
    expect(`${url.origin}${url.pathname}`).toBe(
      "https://login.microsoftonline.com/common/v2.0/authorize",
    );
    expect(url.searchParams.get("client_id")).toBe("test-ms-client");
    expect(url.searchParams.get("redirect_uri")).toBe(
      "http://localhost:8080/api/v1/auth/oidc/microsoft/callback",
    );
    expect(url.searchParams.get("code_challenge_method")).toBe("S256");
  });

  it("trusts the e-mail of a personal account", async () => {
    await expect(exchangeAs(PERSONAL)).resolves.toEqual({
      subject: "ms-alice",
      email: "alice@example.com",
      emailVerified: true,
    });
  });

  it("trusts the e-mail of a work account when the domain is verified", async () => {
    await expect(exchangeAs(WORK_VERIFIED)).resolves.toMatchObject({
      emailVerified: true,
    });
  });

  it.each<[string, FakeUser]>([
    ["without xms_edov", WORK_UNVERIFIED],
    [
      "with xms_edov false",
      { ...WORK_UNVERIFIED, claims: { tid: CONTOSO, xms_edov: false } },
    ],
    [
      "with an email_verified claim, which Microsoft never vouches for",
      { ...WORK_UNVERIFIED, email_verified: true },
    ],
  ])("does not trust the e-mail of a work account %s", async (_, user) => {
    await expect(exchangeAs(user)).resolves.toMatchObject({
      emailVerified: false,
    });
  });

  it("rejects an ID token whose issuer is not the tenant of its tid", async () => {
    fake.overrides = {
      iss: "https://login.microsoftonline.com/00000000-0000-0000-0000-000000000000/v2.0",
    };
    await expect(exchangeAs(PERSONAL)).rejects.toThrow();
  });

  it("rejects an ID token for another client", async () => {
    fake.overrides = { aud: "test-client" };
    await expect(exchangeAs(PERSONAL)).rejects.toThrow();
  });
});

describe("login with Microsoft", () => {
  it("creates the account and hands out AREA tokens", async () => {
    const { token } = await clientLogin("microsoft", PERSONAL);
    expect(token?.status).toBe(200);
    const [user] = await db.select().from(users);
    expect(user?.email).toBe("alice@example.com");
    const linked = await db
      .select()
      .from(accounts)
      .where(eq(accounts.userId, user?.id ?? ""));
    expect(linked).toMatchObject([
      { provider: "microsoft", providerAccountId: "ms-alice" },
    ]);
  });

  it("refuses a work account whose e-mail is not vouched for", async () => {
    const { back } = await clientLogin("microsoft", WORK_UNVERIFIED);
    expect(back.searchParams.get("error")).toBe("email_not_verified");
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it("links Google and Microsoft identities of the same verified e-mail", async () => {
    await clientLogin("microsoft", PERSONAL);

    vi.unstubAllGlobals();
    fake = await FakeOidcProvider.create(FAKE_GOOGLE);
    fake.install();
    const { token } = await clientLogin("google", {
      sub: "google-alice",
      email: "Alice@Example.com",
      email_verified: true,
    });

    expect(token?.status).toBe(200);
    expect(await db.select().from(users)).toHaveLength(1);
    const providers = (await db.select().from(accounts))
      .map((a) => a.provider)
      .sort();
    expect(providers).toEqual(["google", "microsoft"]);
  });
});
