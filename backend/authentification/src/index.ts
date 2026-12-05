import type { Server } from "node:http";
import { serve } from "@hono/node-server";
import { swaggerUI } from "@hono/swagger-ui";
import { PORT, PUBLIC_BASE_PATH, PUBLIC_ORIGIN } from "./lib/env.js";
import { client } from "./lib/drizzle.js";
import { log } from "./lib/logger.js";
import { createRouter, notFound, onError } from "./lib/openapi.js";
import { health } from "./routes/health.js";

const app = createRouter();

app.route("/health", health);

// Public contract of auth-service, aggregated by the gateway on /api/docs.
// OpenAPI 3.1 to stay compatible with doc/api/v0/auth.openapi.yaml.
// Under the path of PUBLIC_URL: the gateway forwards that prefix as is.
app.doc31(`${PUBLIC_BASE_PATH}/doc`, {
  openapi: "3.1.0",
  info: {
    title: "AREA auth-service",
    version: "0.1.0",
    description: "Accounts, local and OIDC login, user JWTs and JWKS.",
  },
  servers: [{ url: PUBLIC_ORIGIN, description: "Gateway" }],
});
app.get(
  `${PUBLIC_BASE_PATH}/ui`,
  swaggerUI({ url: `${PUBLIC_BASE_PATH}/doc` }),
);

app.notFound(notFound);
app.onError(onError);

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
