import { createLocalJWKSet, jwtVerify, SignJWT } from "jose";
import { generateKeyPairSync } from "node:crypto";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import { PUBLIC_ORIGIN } from "../src/lib/env.js";
import { resetLoginThrottle } from "../src/lib/login-throttle.js";
import { signingKid } from "../src/lib/signing-key.js";
import { resetDatabase } from "./db.js";
import { post, registerVerified } from "./helpers.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

const EMAIL = "ada@example.com";
const PASSWORD = "correct horse battery";

beforeEach(async () => {
  vi.restoreAllMocks();
  resetLoginThrottle();
  await resetDatabase();
});

async function fetchJwks() {
  const res = await app.request("/.well-known/jwks.json");
  return { res, body: await res.json() };
}

describe("GET /.well-known/jwks.json", () => {
  it("publishes the Ed25519 public key with its kid, cacheable 10 minutes", async () => {
    const { res, body } = await fetchJwks();

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=600");
    expect(body).toEqual({
      keys: [
        {
          kty: "OKP",
          crv: "Ed25519",
          x: expect.any(String),
          kid: signingKid,
          alg: "EdDSA",
          use: "sig",
        },
      ],
    });
  });

  it("verifies an access token from /login with the published key only", async () => {
    await registerVerified(EMAIL, PASSWORD);
    const login = await post("/login", { email: EMAIL, password: PASSWORD });
    const { accessToken } = await login.json();
    const { body } = await fetchJwks();

    const { payload, protectedHeader } = await jwtVerify(
      accessToken,
      createLocalJWKSet(body),
      { issuer: PUBLIC_ORIGIN, audience: "area-api", algorithms: ["EdDSA"] },
    );

    expect(protectedHeader.kid).toBe(signingKid);
    expect(payload.sub).toEqual(expect.any(String));
  });

  it("does not verify a token signed by another key", async () => {
    const other = generateKeyPairSync("ed25519").privateKey;
    const forged = await new SignJWT({})
      .setProtectedHeader({ alg: "EdDSA", kid: signingKid })
      .setIssuer(PUBLIC_ORIGIN)
      .setAudience("area-api")
      .setExpirationTime("15m")
      .sign(other);
    const { body } = await fetchJwks();

    await expect(
      jwtVerify(forged, createLocalJWKSet(body), { audience: "area-api" }),
    ).rejects.toThrow();
  });
});
