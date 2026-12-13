import { createLocalJWKSet, jwtVerify } from "jose";
import { describe, expect, it, vi } from "vitest";
import { app } from "../src/app.js";
import { PUBLIC_ORIGIN } from "../src/lib/env.js";

vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

// Matches WORKER_CLIENT_SECRET_SHA256 in vitest.config.ts.
const SECRET = "test-worker-secret";

function basic(id: string, secret: string): string {
  return `Basic ${Buffer.from(`${id}:${secret}`).toString("base64")}`;
}

function requestToken(
  fields: Record<string, string>,
  authorization: string | null = basic("worker", SECRET),
): Promise<Response> {
  const headers: Record<string, string> = {
    "Content-Type": "application/x-www-form-urlencoded",
  };
  if (authorization !== null) headers["Authorization"] = authorization;
  return Promise.resolve(
    app.request("/internal/oauth/token", {
      method: "POST",
      headers,
      body: new URLSearchParams(fields).toString(),
    }),
  );
}

const CONNECTOR = {
  grant_type: "client_credentials",
  audience: "connector-service",
  scope: "credentials:read",
};

describe("POST /internal/oauth/token", () => {
  it("issues a 5-minute service token the JWKS verifies", async () => {
    const res = await requestToken(CONNECTOR);

    expect(res.status).toBe(200);
    expect(res.headers.get("Cache-Control")).toBe("no-store");
    const body = await res.json();
    expect(body).toEqual({
      access_token: expect.any(String),
      token_type: "Bearer",
      expires_in: 300,
      scope: "credentials:read",
    });

    const jwks = await (await app.request("/.well-known/jwks.json")).json();
    const { payload } = await jwtVerify(
      body.access_token,
      createLocalJWKSet(jwks),
      {
        issuer: PUBLIC_ORIGIN,
        audience: "connector-service",
        algorithms: ["EdDSA"],
      },
    );
    expect(payload.sub).toBe("svc:worker");
    expect(payload.scope).toBe("credentials:read");
    expect(payload.jti).toEqual(expect.any(String));
    expect(payload.exp! - payload.iat!).toBe(300);
  });

  it("accepts credentials form-urlencoded before Basic encoding", async () => {
    const res = await requestToken(
      CONNECTOR,
      basic("worker", encodeURIComponent(SECRET)),
    );
    expect(res.status).toBe(200);
  });

  it.each([
    ["a wrong secret", basic("worker", "wrong")],
    ["an unknown client", basic("someone", SECRET)],
    ["no Authorization header", null],
    ["a Bearer header", "Bearer abc"],
    ["a malformed Basic value", "Basic !!!"],
  ])("answers 401 INVALID_CLIENT to %s", async (_, authorization) => {
    const res = await requestToken(CONNECTOR, authorization);

    expect(res.status).toBe(401);
    expect(res.headers.get("WWW-Authenticate")).toBe("Basic");
    expect(res.headers.get("Content-Type")).toBe("application/problem+json");
    expect(await res.json()).toMatchObject({ code: "INVALID_CLIENT" });
  });

  it("refuses an audience the client may not target", async () => {
    const res = await requestToken({ ...CONNECTOR, audience: "auth-service" });

    expect(res.status).toBe(400);
    expect(await res.json()).toMatchObject({ code: "INVALID_TARGET" });
  });

  it.each(["credentials:write", "workflows:read", "credentials:read admin"])(
    "refuses the scope %j on connector-service",
    async (scope) => {
      const res = await requestToken({ ...CONNECTOR, scope });

      expect(res.status).toBe(400);
      expect(await res.json()).toMatchObject({ code: "INVALID_SCOPE" });
    },
  );

  it("refuses another grant type", async () => {
    const res = await requestToken({ ...CONNECTOR, grant_type: "password" });

    expect(res.status).toBe(422);
    expect(await res.json()).toMatchObject({ code: "VALIDATION_FAILED" });
  });

  it("is not part of the public contract", async () => {
    const spec = await (await app.request("/api/v1/auth/doc")).json();

    expect(Object.keys(spec.paths)).not.toContain("/internal/oauth/token");
    expect(JSON.stringify(spec)).not.toContain("client_credentials");
  });
});
