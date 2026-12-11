import { createHash } from "node:crypto";
import {
  randomNonce,
  randomPKCECodeVerifier,
  randomState,
} from "openid-client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { OidcProvider } from "../src/lib/oidc.js";
import {
  FAKE_CLIENT_ID,
  FAKE_ISSUER,
  FakeOidcProvider,
  type FakeUser,
  type IdTokenOverrides,
} from "./fake-oidc.js";

const CALLBACK = "http://localhost:8080/api/v1/auth/oidc/google/callback";
const ALICE: FakeUser = {
  sub: "google-alice",
  email: "alice@example.com",
  email_verified: true,
};

let fake: FakeOidcProvider;
let google: OidcProvider;

// A fresh copy of the module per test: discovery and its cache start over.
async function loadGoogle(): Promise<OidcProvider | null> {
  vi.resetModules();
  const { oidcProvider } = await import("../src/lib/oidc.js");
  return oidcProvider("google");
}

beforeEach(async () => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  fake = await FakeOidcProvider.create();
  fake.install();
  const provider = await loadGoogle();
  if (!provider) throw new Error("Google is not configured in vitest.config");
  google = provider;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

// Runs start -> login at the provider -> exchange, as the routes will.
async function loginAs(
  user: FakeUser,
  tamper: { verifier?: string; state?: string } = {},
): Promise<ReturnType<OidcProvider["exchange"]>> {
  const state = randomState();
  const nonce = randomNonce();
  const codeVerifier = randomPKCECodeVerifier();
  const url = await google.authorizationUrl({ state, nonce, codeVerifier });
  const callbackParams = fake.login(url, user);
  return google.exchange({
    callbackParams,
    state: tamper.state ?? state,
    nonce,
    codeVerifier: tamper.verifier ?? codeVerifier,
  });
}

describe("Google OIDC provider", () => {
  it("is null when Google is not configured", async () => {
    vi.stubEnv("GOOGLE_CLIENT_ID", "");
    vi.stubEnv("GOOGLE_CLIENT_SECRET", "");
    expect(await loadGoogle()).toBeNull();
  });

  it("announces the callback route under PUBLIC_URL", () => {
    expect(google.callbackUrl).toBe(CALLBACK);
  });

  it("builds the authorization URL with PKCE S256, state and nonce", async () => {
    const codeVerifier = randomPKCECodeVerifier();
    const url = await google.authorizationUrl({
      state: "the-state",
      nonce: "the-nonce",
      codeVerifier,
    });
    expect(`${url.origin}${url.pathname}`).toBe(`${FAKE_ISSUER}/authorize`);
    expect(Object.fromEntries(url.searchParams)).toEqual({
      client_id: FAKE_CLIENT_ID,
      redirect_uri: CALLBACK,
      response_type: "code",
      scope: "openid email profile",
      state: "the-state",
      nonce: "the-nonce",
      code_challenge: createHash("sha256")
        .update(codeVerifier)
        .digest("base64url"),
      code_challenge_method: "S256",
    });
  });

  it("exchanges the code and returns the identity of the ID token", async () => {
    await expect(loginAs(ALICE)).resolves.toEqual({
      subject: "google-alice",
      email: "alice@example.com",
      emailVerified: true,
    });
  });

  it("treats a missing email_verified claim as not verified", async () => {
    const { email_verified: _, ...unverified } = ALICE;
    await expect(loginAs(unverified)).resolves.toMatchObject({
      emailVerified: false,
    });
  });

  it("rejects an ID token without e-mail", async () => {
    await expect(loginAs({ sub: "no-mail" })).rejects.toThrow(
      "no e-mail in the ID token",
    );
  });

  it("rejects a wrong PKCE verifier", async () => {
    await expect(
      loginAs(ALICE, { verifier: randomPKCECodeVerifier() }),
    ).rejects.toThrow();
  });

  it("rejects a callback whose state is not the expected one", async () => {
    await expect(loginAs(ALICE, { state: randomState() })).rejects.toThrow();
  });

  it.each<[string, IdTokenOverrides]>([
    ["another nonce", { nonce: "replayed-nonce" }],
    ["another issuer", { iss: "https://evil.test" }],
    ["another audience", { aud: "other-client" }],
  ])("rejects an ID token with %s", async (_, overrides) => {
    fake.overrides = overrides;
    await expect(loginAs(ALICE)).rejects.toThrow();
  });

  it("rejects a code used twice", async () => {
    const state = randomState();
    const nonce = randomNonce();
    const codeVerifier = randomPKCECodeVerifier();
    const url = await google.authorizationUrl({ state, nonce, codeVerifier });
    const callbackParams = fake.login(url, ALICE);
    const request = { callbackParams, state, nonce, codeVerifier };
    await google.exchange(request);
    await expect(google.exchange(request)).rejects.toThrow();
  });

  it("caches the discovery document", async () => {
    await loginAs(ALICE);
    await loginAs(ALICE);
    expect(fake.discoveryCalls).toBe(1);
  });

  it("retries the discovery after a failure", async () => {
    fake.failDiscovery = true;
    await expect(loginAs(ALICE)).rejects.toThrow();
    fake.failDiscovery = false;
    await expect(loginAs(ALICE)).resolves.toMatchObject({
      subject: "google-alice",
    });
    expect(fake.discoveryCalls).toBe(2);
  });
});
