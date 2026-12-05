import { sql } from "drizzle-orm";
import { db } from "./drizzle.js";

const CHECK_TIMEOUT_MS = 2000;

// Readiness probe of the database: "ok", or "error: <reason>" after at most
// CHECK_TIMEOUT_MS so that /health/ready never hangs on a dead connection.
export async function checkPostgres(): Promise<string> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error("timeout")), CHECK_TIMEOUT_MS);
  });
  try {
    await Promise.race([db.execute(sql`select 1`), timeout]);
    return "ok";
  } catch (err) {
    const reason = err instanceof Error ? err.message : String(err);
    return `error: ${reason.slice(0, 100)}`;
  } finally {
    clearTimeout(timer);
  }
}
