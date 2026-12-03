import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { drizzle } from "drizzle-orm/postgres-js";
import { sql } from "drizzle-orm";
import { Hono } from "hono";
import postgres from "postgres";

function log(msg: string, extra: Record<string, unknown> = {}): void {
  console.log(
    JSON.stringify({
      time: new Date().toISOString(),
      level: "info",
      msg,
      ...extra,
    }),
  );
}

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) {
  console.error("missing required environment variable: DATABASE_URL");
  process.exit(1);
}
const port = Number(process.env["PORT"] ?? 8080);

// Lazy, long-lived pool: postgres-js connects on first query and reconnects as needed.
const client = postgres(databaseUrl, { max: 5, connect_timeout: 2 });
const db = drizzle(client);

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

const app = new Hono();

app.get("/health/live", (c) => c.json({ status: "ok" }));

app.get("/health/ready", async (c) => {
  const checks = { postgres: await checkPostgres() };
  const ok = Object.values(checks).every((v) => v === "ok");
  return c.json({ status: ok ? "ok" : "error", checks }, ok ? 200 : 503);
});

const server = serve(
  { fetch: app.fetch, port, hostname: "0.0.0.0" },
  (info) => {
    log("auth-service started", { port: info.port });
  },
);

function shutdown(signal: string): void {
  log("shutting down", { signal });
  server.close(() => {
    client.end({ timeout: 2 }).finally(() => process.exit(0));
  });
  (server as Server).closeAllConnections();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
