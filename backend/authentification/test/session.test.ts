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

async function login(): Promise<{ accessToken: string; refreshToken: string }> {
  const res = await post("/login", { email: EMAIL, password: PASSWORD });
  return res.json();
}

async function refresh(refreshToken: string): Promise<Response> {
  return post("/refresh", { refreshToken });
}

describe("POST /refresh", () => {
  beforeEach(() => registerVerified(EMAIL, PASSWORD));

  it("rotates the refresh token within the same family", async () => {
    const first = await login();

    const res = await refresh(first.refreshToken);
    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const pair = await res.json();
    expect(pair.refreshToken).not.toBe(first.refreshToken);
    const { payload } = await jwtVerify(
      pair.accessToken,
      createPublicKey(signingKey),
      { issuer: "http://localhost:8080", audience: "area-api" },
    );
    const [user] = await db.select().from(users);
    expect(payload.sub).toBe(user?.id);

    const rows = await db.select().from(refreshTokens);
    expect(rows).toHaveLength(2);
    expect(new Set(rows.map((r) => r.familyId)).size).toBe(1);
    const old = rows.find(
      (r) => r.tokenHash === hashOpaqueToken(first.refreshToken),
    );
    expect(old?.revokedAt).not.toBeNull();
  });

  it("revokes the whole family when a rotated token comes back", async () => {
    const first = await login();
    const second = await (await refresh(first.refreshToken)).json();

    const reuse = await refresh(first.refreshToken);
    expect(reuse.status).toBe(401);
    expect((await reuse.json()).code).toBe("INVALID_REFRESH_TOKEN");

    // The thief's copy and the user's token are both dead.
    expect((await refresh(second.refreshToken)).status).toBe(401);
    const rows = await db.select().from(refreshTokens);
    expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
  });

  it("keeps the other sessions of the user when a family is revoked", async () => {
    const phone = await login();
    const laptop = await login();
    await refresh(phone.refreshToken);
    await refresh(phone.refreshToken);

    expect((await refresh(laptop.refreshToken)).status).toBe(200);
  });

  it("answers 401 for an unknown or expired token", async () => {
    expect((await refresh("not-a-token")).status).toBe(401);

    const { refreshToken } = await login();
    await db
      .update(refreshTokens)
      .set({ expiresAt: new Date(Date.now() - 1000) });
    const res = await refresh(refreshToken);
    expect(res.status).toBe(401);
    expect(res.headers.get("Content-Type")).toBe("application/problem+json");
  });

  it("puts the current role in the new access token", async () => {
    const { refreshToken } = await login();
    await db.update(users).set({ role: "admin" });

    const { accessToken } = await (await refresh(refreshToken)).json();
    const { payload } = await jwtVerify(
      accessToken,
      createPublicKey(signingKey),
      { issuer: "http://localhost:8080", audience: "area-api" },
    );
    expect(payload.role).toBe("admin");
  });

  it("answers 422 for a missing token", async () => {
    expect((await post("/refresh", {})).status).toBe(422);
    expect((await post("/refresh", { refreshToken: "" })).status).toBe(422);
  });
});

describe("POST /logout", () => {
  beforeEach(() => registerVerified(EMAIL, PASSWORD));

  it("revokes the token and its whole family", async () => {
    const first = await login();
    const second = await (await refresh(first.refreshToken)).json();

    const res = await post("/logout", { refreshToken: second.refreshToken });
    expect(res.status).toBe(204);
    expect((await refresh(second.refreshToken)).status).toBe(401);
    const rows = await db.select().from(refreshTokens);
    expect(rows.every((r) => r.revokedAt !== null)).toBe(true);
  });

  it("leaves the other sessions open", async () => {
    const phone = await login();
    const laptop = await login();

    await post("/logout", { refreshToken: phone.refreshToken });

    expect((await refresh(laptop.refreshToken)).status).toBe(200);
  });

  it("answers 204 for an unknown or already revoked token", async () => {
    expect((await post("/logout", { refreshToken: "unknown" })).status).toBe(
      204,
    );
    const { refreshToken } = await login();
    await post("/logout", { refreshToken });
    expect((await post("/logout", { refreshToken })).status).toBe(204);
  });

  it("answers 422 for a missing token", async () => {
    expect((await post("/logout", {})).status).toBe(422);
  });
});
