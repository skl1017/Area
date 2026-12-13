import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

// env.ts is evaluated at import time: each test sets the environment, then
// imports a fresh copy. process.exit is turned into a throw so a failed
// validation can be asserted.

type Env = typeof import("../src/lib/env.js");

async function loadEnv(vars: Record<string, string>): Promise<Env> {
  for (const [name, value] of Object.entries(vars)) vi.stubEnv(name, value);
  vi.resetModules();
  return import("../src/lib/env.js");
}

beforeEach(() => {
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(process, "exit").mockImplementation((code) => {
    throw new Error(`process.exit(${String(code)})`);
  });
});

afterEach(() => {
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe("Google OIDC client", () => {
  it("is disabled when both credentials are empty", async () => {
    const env = await loadEnv({
      GOOGLE_CLIENT_ID: "",
      GOOGLE_CLIENT_SECRET: "",
    });
    expect(env.GOOGLE).toBeNull();
  });

  it("is enabled with both credentials, with the Google issuer", async () => {
    const env = await loadEnv({
      GOOGLE_CLIENT_ID: "id",
      GOOGLE_CLIENT_SECRET: "secret",
    });
    expect(env.GOOGLE).toEqual({
      issuer: "https://accounts.google.com",
      clientId: "id",
      clientSecret: "secret",
    });
  });

  it.each([
    { GOOGLE_CLIENT_ID: "id", GOOGLE_CLIENT_SECRET: "" },
    { GOOGLE_CLIENT_ID: "", GOOGLE_CLIENT_SECRET: "secret" },
  ])("stops the process when only one credential is set (%o)", async (vars) => {
    await expect(loadEnv(vars)).rejects.toThrow("process.exit(1)");
  });
});

describe("OIDC redirect URI allowlist", () => {
  it("defaults to the web callback and the mobile deep link", async () => {
    const env = await loadEnv({
      WEB_URL: "https://area.example",
      OIDC_REDIRECT_URIS: "",
    });
    expect(env.OIDC_REDIRECT_URIS).toEqual([
      "https://area.example/auth/callback",
      "area://auth/callback",
    ]);
  });

  it("reads a comma-separated list, spaces ignored", async () => {
    const env = await loadEnv({
      OIDC_REDIRECT_URIS: "http://localhost:5173/cb , area://cb",
    });
    expect(env.OIDC_REDIRECT_URIS).toEqual([
      "http://localhost:5173/cb",
      "area://cb",
    ]);
  });

  it.each(["not a url", "http://localhost/cb#frag", " , "])(
    "stops the process on %j",
    async (raw) => {
      await expect(loadEnv({ OIDC_REDIRECT_URIS: raw })).rejects.toThrow(
        "process.exit(1)",
      );
    },
  );
});

describe("worker service client", () => {
  it("is disabled when its secret hash is empty", async () => {
    const env = await loadEnv({ WORKER_CLIENT_SECRET_SHA256: "" });
    expect(env.WORKER_CLIENT_SECRET_SHA256).toBeNull();
  });

  it("reads a SHA-256 hash, lowercased", async () => {
    const hash = "AB".repeat(32);
    const env = await loadEnv({ WORKER_CLIENT_SECRET_SHA256: hash });
    expect(env.WORKER_CLIENT_SECRET_SHA256).toBe(hash.toLowerCase());
  });

  it.each(["dev-worker-secret", "ab".repeat(31), "zz".repeat(32)])(
    "stops the process on %j",
    async (raw) => {
      await expect(
        loadEnv({ WORKER_CLIENT_SECRET_SHA256: raw }),
      ).rejects.toThrow("process.exit(1)");
    },
  );
});
