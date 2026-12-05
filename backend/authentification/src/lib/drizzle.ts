import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as relations from "../db/relations.js";
import * as tables from "../db/schema.js";
import { DATABASE_URL } from "./env.js";
import { log } from "./logger.js";

// Lazy, long-lived pool: postgres-js connects on first query and reconnects as needed.
export const client = postgres(DATABASE_URL, {
  max: 5,
  connect_timeout: 2,
  // Default prints the whole notice with console.log, breaking JSON logs.
  onnotice: (notice) => log("postgres notice", { message: notice.message }),
});
// camelCase in TypeScript, snake_case in the database (same as drizzle.config.ts).
export const db = drizzle(client, {
  schema: { ...tables, ...relations },
  casing: "snake_case",
});
