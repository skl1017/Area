import { eq } from "drizzle-orm";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { accounts, users } from "../src/db/schema.js";
import { db, resetDatabase } from "./db.js";
import { captureMails, post, tokenFrom } from "./helpers.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

const PASSWORD = "correct horse battery";

beforeEach(async () => {
  vi.restoreAllMocks();
  await resetDatabase();
});

describe("POST /register", () => {
  it("creates the account, hashes the password and sends the e-mail", async () => {
    const mails = captureMails();
    const res = await post("/register", {
      email: "Ada@Example.com",
      password: PASSWORD,
      locale: "en",
    });

    expect(res.status).toBe(201);
    expect(res.headers.get("Location")).toBe("/api/v1/auth/me");
    const body = await res.json();
    expect(body).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{14}7/),
      email: "Ada@Example.com",
      emailVerified: false,
      locale: "en",
      identities: [],
      createdAt: expect.any(String),
    });

    const [account] = await db
      .select()
      .from(accounts)
      .where(eq(accounts.userId, body.id));
    expect(account?.provider).toBe("local");
    expect(account?.passwordHash).toMatch(
      /^\$argon2id\$v=19\$m=19456,t=2,p=1\$/,
    );

    expect(mails).toHaveLength(1);
    expect(mails[0]?.to).toBe("Ada@Example.com");
    expect(mails[0]?.subject).toMatch(/Confirm/);
    expect(mails[0]?.text).toContain(
      "http://localhost:8081/verify-email?token=",
    );
  });

  it("defaults the locale to fr", async () => {
    const mails = captureMails();
    const res = await post("/register", {
      email: "ada@example.com",
      password: PASSWORD,
    });
    expect((await res.json()).locale).toBe("fr");
    expect(mails[0]?.subject).toMatch(/Confirmez/);
  });

  it("answers 409 EMAIL_TAKEN whatever the case of the e-mail", async () => {
    captureMails();
    await post("/register", { email: "ada@example.com", password: PASSWORD });
    const res = await post("/register", {
      email: "ADA@example.com",
      password: PASSWORD,
    });

    expect(res.status).toBe(409);
    expect(res.headers.get("Content-Type")).toBe("application/problem+json");
    expect(await res.json()).toMatchObject({
      type: "/problems/email-taken",
      status: 409,
      code: "EMAIL_TAKEN",
    });
    expect(await db.select().from(users)).toHaveLength(1);
  });

  it("still creates the account when the e-mail cannot be sent", async () => {
    const { mailer } = await import("../src/lib/mailer.js");
    vi.spyOn(mailer, "send").mockRejectedValue(new Error("SMTP down"));
    const res = await post("/register", {
      email: "ada@example.com",
      password: PASSWORD,
    });
    expect(res.status).toBe(201);
  });

  it.each([
    [{ email: "not-an-email", password: PASSWORD }, "body.email"],
    [{ email: "ada@example.com", password: "too short" }, "body.password"],
    [{ email: "ada@example.com", password: "x".repeat(129) }, "body.password"],
    [
      { email: "ada@example.com", password: PASSWORD, locale: "de" },
      "body.locale",
    ],
    [{ email: "ada@example.com", password: PASSWORD, admin: true }, "body"],
  ])("answers 422 VALIDATION_FAILED for %j", async (input, location) => {
    const res = await post("/register", input);
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe("VALIDATION_FAILED");
    expect(body.errors.map((e: { location: string }) => e.location)).toContain(
      location,
    );
    expect(JSON.stringify(body)).not.toContain(PASSWORD);
  });
});

describe("POST /verify-email", () => {
  async function register(): Promise<string> {
    const mails = captureMails();
    await post("/register", { email: "ada@example.com", password: PASSWORD });
    return tokenFrom(mails[0]);
  }

  it("confirms the e-mail address once", async () => {
    const token = await register();

    const res = await post("/verify-email", { token });
    expect(res.status).toBe(204);
    const [user] = await db.select().from(users);
    expect(user?.emailVerifiedAt).toBeInstanceOf(Date);

    const again = await post("/verify-email", { token });
    expect(again.status).toBe(400);
    expect((await again.json()).code).toBe("INVALID_TOKEN");
  });

  it("refuses an unknown token", async () => {
    const res = await post("/verify-email", { token: "nope" });
    expect(res.status).toBe(400);
    expect((await res.json()).code).toBe("INVALID_TOKEN");
  });

  it("refuses an expired token", async () => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(Date.now() - 25 * 60 * 60 * 1000);
    const token = await register();
    vi.useRealTimers();

    const res = await post("/verify-email", { token });
    expect(res.status).toBe(400);
  });

  it("answers 422 on an empty token", async () => {
    const res = await post("/verify-email", { token: "" });
    expect(res.status).toBe(422);
  });
});

describe("POST /verify-email/resend", () => {
  it("sends a new link and revokes the previous one", async () => {
    const mails = captureMails();
    await post("/register", { email: "ada@example.com", password: PASSWORD });

    const res = await post("/verify-email/resend", {
      email: "ADA@example.com",
    });
    expect(res.status).toBe(202);
    expect(mails).toHaveLength(2);

    expect(
      (await post("/verify-email", { token: tokenFrom(mails[0]) })).status,
    ).toBe(400);
    expect(
      (await post("/verify-email", { token: tokenFrom(mails[1]) })).status,
    ).toBe(204);
  });

  it("answers 202 without sending anything for an unknown address", async () => {
    const mails = captureMails();
    const res = await post("/verify-email/resend", {
      email: "who@example.com",
    });
    expect(res.status).toBe(202);
    expect(mails).toHaveLength(0);
  });

  it("answers 202 without sending anything for a confirmed address", async () => {
    const mails = captureMails();
    await post("/register", { email: "ada@example.com", password: PASSWORD });
    await post("/verify-email", { token: tokenFrom(mails[0]) });

    const res = await post("/verify-email/resend", {
      email: "ada@example.com",
    });
    expect(res.status).toBe(202);
    expect(mails).toHaveLength(1);
  });
});
