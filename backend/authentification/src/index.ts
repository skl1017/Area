import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { app } from "./app.js";
import { migrateDatabase } from "./db/migrate.js";
import { AMQP_URL, PORT } from "./lib/env.js";
import { client } from "./lib/drizzle.js";
import { log } from "./lib/logger.js";
import { startOutboxRelay, stopOutboxRelay } from "./lib/outbox-relay.js";
import { closeRabbitmq } from "./lib/rabbitmq.js";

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

// Publishes the events of the outbox (user.deleted).
if (AMQP_URL) startOutboxRelay();

function shutdown(signal: string): void {
  log("shutting down", { signal });
  stopOutboxRelay();
  server.close(() => {
    closeRabbitmq()
      .then(() => client.end({ timeout: 2 }))
      .finally(() => process.exit(0));
  });
  (server as Server).closeAllConnections();
}
process.on("SIGTERM", () => shutdown("SIGTERM"));
process.on("SIGINT", () => shutdown("SIGINT"));
