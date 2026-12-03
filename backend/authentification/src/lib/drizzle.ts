import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import { DATABASE_URL } from "./env.js";

// Lazy, long-lived pool: postgres-js connects on first query and reconnects as needed.
export const client = postgres(DATABASE_URL, { max: 5, connect_timeout: 2 });
export const db = drizzle(client);
