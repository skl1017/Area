import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["test/**/*.test.ts"],
    // Read by src/lib/env.ts at import time. The database is replaced by an
    // in-process PGlite (test/db.ts), DATABASE_URL is never dialled.
    env: {
      DATABASE_URL: "postgres://unused@localhost:1/unused",
      PUBLIC_URL: "http://localhost:8080/api/v1/auth",
      WEB_URL: "http://localhost:8081",
      SMTP_URL: "",
      JWT_PRIVATE_KEY_FILE: "",
      // Answered by the fake Google of test/fake-oidc.ts (stubbed fetch).
      GOOGLE_CLIENT_ID: "test-client",
      GOOGLE_CLIENT_SECRET: "test-secret",
      // SHA-256 of "test-worker-secret" (test/service-token.test.ts).
      WORKER_CLIENT_SECRET_SHA256:
        "4525f717dfd17fe2ebd15b3ef2105ae3dc6224ca7fd55bb200eaefdb3a1604cb",
    },
    // Argon2id hashes take tens of milliseconds each.
    testTimeout: 20_000,
  },
});
