import { createPublicKey } from "node:crypto";
import { jwtVerify } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { refreshTokens, users } from "../src/db/schema.js";
import { resetLoginThrottle } from "../src/lib/login-throttle.js";
import { hashOpaqueToken } from "../src/lib/opaque-token.js";
import { signingKey, signingKid } from "../src/lib/signing-key.js";
import { db, resetDatabase } from "./db.js";
import { captureMails, post, registerVerified } from "./helpers.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

const EMAIL = "ada@example.com";
const PASSWORD = "correct horse battery";

beforeEach(async () => {
  vi.restoreAllMocks();
  vi.useRealTimers();
  resetLoginThrottle();
  await resetDatabase();
});

describe("POST /login", () => {
  it("returns a token pair for a confirmed account", async () => {
    await registerVerified(EMAIL, PASSWORD);

    const res = await post("/login", {
      email: "ADA@example.com",
      password: PASSWORD,
    });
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
    const { payload, protectedHeader } = await jwtVerify(
      pair.accessToken,
      createPublicKey(signingKey),
      { issuer: "http://localhost:8080", audience: "area-api" },
    );
    expect(protectedHeader).toMatchObject({ alg: "EdDSA", kid: signingKid });
    expect(payload.sub).toBe(user?.id);
    expect(payload.role).toBe("user");
    expect(payload.exp! - payload.iat!).toBe(900);
    expect(payload.jti).toEqual(expect.any(String));

    const [stored] = await db.select().from(refreshTokens);
    expect(stored?.tokenHash).toBe(hashOpaqueToken(pair.refreshToken));
    expect(stored?.userId).toBe(user?.id);
  });

  it("puts role admin in the access token of an admin", async () => {
    await registerVerified(EMAIL, PASSWORD);
    await db.update(users).set({ role: "admin" });

    const res = await post("/login", { email: EMAIL, password: PASSWORD });
    expect(res.status).toBe(200);
    const { accessToken } = await res.json();
    const { payload } = await jwtVerify(
      accessToken,
      createPublicKey(signingKey),
      { issuer: "http://localhost:8080", audience: "area-api" },
    );
    expect(payload.role).toBe("admin");
  });

  it("answers 401 INVALID_CREDENTIALS for a wrong password", async () => {
    await registerVerified(EMAIL, PASSWORD);
    const res = await post("/login", {
      email: EMAIL,
      password: "wrong password!",
    });
    expect(res.status).toBe(401);
    expect(await res.json()).toMatchObject({
      code: "INVALID_CREDENTIALS",
      type: "/problems/invalid-credentials",
    });
  });

  it("answers the same 401 for an unknown e-mail", async () => {
    const res = await post("/login", {
      email: "who@example.com",
      password: PASSWORD,
    });
    expect(res.status).toBe(401);
    expect((await res.json()).code).toBe("INVALID_CREDENTIALS");
  });

  it("answers 403 EMAIL_NOT_VERIFIED only when the password is right", async () => {
    captureMails();
    await post("/register", { email: EMAIL, password: PASSWORD });

    const right = await post("/login", { email: EMAIL, password: PASSWORD });
    expect(right.status).toBe(403);
    expect((await right.json()).code).toBe("EMAIL_NOT_VERIFIED");

    const wrong = await post("/login", {
      email: EMAIL,
      password: "wrong password!",
    });
    expect(wrong.status).toBe(401);
    expect(await db.select().from(refreshTokens)).toHaveLength(0);
  });

  it("answers 422 on an invalid body", async () => {
    const res = await post("/login", { email: EMAIL });
    expect(res.status).toBe(422);
    expect((await res.json()).code).toBe("VALIDATION_FAILED");
  });

  it("slows down after repeated failures, then lets the right password in", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    await registerVerified(EMAIL, PASSWORD);

    for (let i = 0; i < 6; i++) {
      const res = await post("/login", {
        email: EMAIL,
        password: "wrong password!",
      });
      expect(res.status).toBe(401);
    }

    const locked = await post("/login", { email: EMAIL, password: PASSWORD });
    expect(locked.status).toBe(429);
    expect(locked.headers.get("Retry-After")).toBe("1");
    expect((await locked.json()).code).toBe("TOO_MANY_ATTEMPTS");

    vi.advanceTimersByTime(1_000);
    expect(
      (await post("/login", { email: EMAIL, password: PASSWORD })).status,
    ).toBe(200);
  });
});
