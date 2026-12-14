import { SignJWT } from "jose";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import {
  accounts,
  emailVerificationTokens,
  outbox,
  refreshTokens,
  users,
} from "../src/db/schema.js";
import { PUBLIC_ORIGIN } from "../src/lib/env.js";
import { relayOnce } from "../src/lib/outbox-relay.js";
import { signingKey, signingKid } from "../src/lib/signing-key.js";
import { ACCESS_TOKEN_AUDIENCE, signAccessToken } from "../src/lib/tokens.js";
import { db, resetDatabase } from "./db.js";
import { BASE, post, registerVerified } from "./helpers.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

const EMAIL = "ada@example.com";
const PASSWORD = "correct horse battery";

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetDatabase();
});

function deleteMe(token?: string): Promise<Response> {
  return Promise.resolve(
    app.request(`${BASE}/me`, {
      method: "DELETE",
      headers: token ? { Authorization: `Bearer ${token}` } : {},
    }),
  );
}

// Signs in for real: the user, a session (refresh token) and a fresh access token.
async function signIn(): Promise<{ userId: string; accessToken: string }> {
  await registerVerified(EMAIL, PASSWORD);
  const res = await post("/login", { email: EMAIL, password: PASSWORD });
  const { accessToken } = await res.json();
  const [user] = await db.select().from(users);
  if (!user) throw new Error("no user");
  return { userId: user.id, accessToken };
}

// Same token as signAccessToken, issued `ageS` seconds ago.
function tokenIssuedAgo(userId: string, ageS: number): Promise<string> {
  const iat = Math.floor(Date.now() / 1000) - ageS;
  return new SignJWT({ role: "user" })
    .setProtectedHeader({ alg: "EdDSA", typ: "JWT", kid: signingKid })
    .setIssuer(PUBLIC_ORIGIN)
    .setSubject(userId)
    .setAudience(ACCESS_TOKEN_AUDIENCE)
    .setIssuedAt(iat)
    .setExpirationTime(iat + 900)
    .sign(signingKey);
}

describe("DELETE /me", () => {
  it("deletes the account and every row of the user, and writes user.deleted", async () => {
    const { userId, accessToken } = await signIn();
    expect(await db.select().from(refreshTokens)).toHaveLength(1);

    const res = await deleteMe(accessToken);
    expect(res.status).toBe(204);

    expect(await db.select().from(users)).toEqual([]);
    expect(await db.select().from(accounts)).toEqual([]);
    expect(await db.select().from(refreshTokens)).toEqual([]);
    expect(await db.select().from(emailVerificationTokens)).toEqual([]);

    const events = await db.select().from(outbox);
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({
      exchange: "area.events",
      routingKey: "user.deleted",
      sentAt: null,
      payload: {
        messageId: expect.any(String),
        type: "user.deleted",
        schemaVersion: 1,
        occurredAt: expect.any(String),
        attempt: 1,
        data: { userId, deletedAt: expect.any(String) },
      },
    });
  });

  it("refuses an access token older than 5 minutes", async () => {
    const { userId } = await signIn();
    const res = await deleteMe(await tokenIssuedAgo(userId, 6 * 60));
    expect(res.status).toBe(403);
    expect(await res.json()).toMatchObject({ code: "REAUTH_REQUIRED" });
    expect(await db.select().from(users)).toHaveLength(1);
    expect(await db.select().from(outbox)).toEqual([]);
  });

  it("requires a valid access token", async () => {
    expect((await deleteMe()).status).toBe(401);
    expect((await deleteMe("not-a-jwt")).status).toBe(401);
  });

  it("answers 401 once the account is gone, without a second event", async () => {
    const { accessToken } = await signIn();
    expect((await deleteMe(accessToken)).status).toBe(204);
    const again = await deleteMe(accessToken);
    expect(again.status).toBe(401);
    expect(await db.select().from(outbox)).toHaveLength(1);
  });

  it("keeps the other accounts", async () => {
    await registerVerified("grace@example.com", PASSWORD);
    const { accessToken } = await signIn();
    expect((await deleteMe(accessToken)).status).toBe(204);
    const left = await db.select().from(users);
    expect(left.map((u) => u.email)).toEqual(["grace@example.com"]);
  });
});

describe("outbox relay", () => {
  it("publishes pending events once, then marks them sent", async () => {
    const userId = (await signIn()).userId;
    await deleteMe(await signAccessToken(userId, "user"));

    const published: unknown[] = [];
    const publish = vi.fn(
      async (exchange: string, key: string, payload: unknown) => {
        published.push({ exchange, key, payload });
      },
    );
    expect(await relayOnce(publish)).toBe(1);
    expect(published).toEqual([
      {
        exchange: "area.events",
        key: "user.deleted",
        payload: expect.objectContaining({
          data: expect.objectContaining({ userId }),
        }),
      },
    ]);
    const [row] = await db.select().from(outbox);
    expect(row?.sentAt).toBeInstanceOf(Date);

    expect(await relayOnce(publish)).toBe(0);
    expect(publish).toHaveBeenCalledTimes(1);
  });

  it("keeps the event pending when the broker does not confirm", async () => {
    const { accessToken } = await signIn();
    await deleteMe(accessToken);

    const failing = vi.fn(async () => {
      throw new Error("broker down");
    });
    await expect(relayOnce(failing)).rejects.toThrow("broker down");
    const [row] = await db.select().from(outbox);
    expect(row?.sentAt).toBeNull();
  });
});
