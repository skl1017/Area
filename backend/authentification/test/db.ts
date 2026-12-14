import { fileURLToPath } from "node:url";
import { PGlite } from "@electric-sql/pglite";
import { sql } from "drizzle-orm";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as relations from "../src/db/relations.js";
import * as tables from "../src/db/schema.js";

// Stand-in for src/lib/drizzle.ts: a real PostgreSQL (WASM) in the test
// process, with the same migrations as production. Each test file gets its
// own instance. Usage, at the top of a test file:
//   vi.mock("../src/lib/drizzle.js", () => import("./db.js"));

export const client = new PGlite();
export const db = drizzle({
  client,
  schema: { ...tables, ...relations },
  casing: "snake_case",
});

await migrate(db, {
  migrationsFolder: fileURLToPath(new URL("../drizzle", import.meta.url)),
});

export async function resetDatabase(): Promise<void> {
  await db.execute(
    sql`truncate users, accounts, refresh_tokens, email_verification_tokens, oidc_login_requests, oidc_authorization_codes, service_clients, outbox cascade`,
  );
}
