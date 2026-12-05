import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { app } from "./app.js";
import { migrateDatabase } from "./db/migrate.js";
import { PORT } from "./lib/env.js";
import { client } from "./lib/drizzle.js";
import { log } from "./lib/logger.js";

// Schema first: the service never serves on a database it does not match.
try {
  await migrateDatabase();
} catch (err) {
  const reason = err instanceof Error ? err.message : String(err);
  log("database migration failed", { reason }, "error");
  await client.end({ timeout: 2 });
  process.exit(1);
}

const server = serve(
  { fetch: app.fetch, port: PORT, hostname: "0.0.0.0" },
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
