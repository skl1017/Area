import { sql } from "drizzle-orm";
import { Hono } from "hono";
import { db } from "../lib/drizzle.js";

const CHECK_TIMEOUT_MS = 2000;

async function checkPostgres(): Promise<string> {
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

export const health = new Hono();

health.get("/live", (c) => c.json({ status: "ok" }));

health.get("/ready", async (c) => {
  const checks = { postgres: await checkPostgres() };
  const ok = Object.values(checks).every((v) => v === "ok");
  return c.json({ status: ok ? "ok" : "error", checks }, ok ? 200 : 503);
});
