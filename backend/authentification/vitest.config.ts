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
    },
    // Argon2id hashes take tens of milliseconds each.
    testTimeout: 20_000,
  },
});
