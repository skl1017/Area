import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { PORT } from "./lib/env.js";
import { client } from "./lib/drizzle.js";
import { log } from "./lib/logger.js";
import { health } from "./routes/health.js";

const app = new Hono();

app.route("/health", health);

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
