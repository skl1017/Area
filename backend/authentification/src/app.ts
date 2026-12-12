import { swaggerUI } from "@hono/swagger-ui";
import { PUBLIC_BASE_PATH, PUBLIC_ORIGIN } from "./lib/env.js";
import { createRouter, notFound, onError } from "./lib/openapi.js";
import { account } from "./routes/account.js";
import { health } from "./routes/health.js";
import { internal } from "./routes/internal.js";
import { keys } from "./routes/keys.js";
import { oidc } from "./routes/oidc.js";
import { session } from "./routes/session.js";

// The HTTP application, without server nor database startup, so that tests
// can call app.request() directly.
export const app = createRouter();

app.route("/health", health);

// Public routes under the path of PUBLIC_URL: the gateway forwards that
// prefix as is. Never hardcode it.
const publicRoot = PUBLIC_BASE_PATH || "/";
app.route(publicRoot, account);
app.route(publicRoot, session);
app.route(publicRoot, oidc);

// Fixed path, outside PUBLIC_URL: the gateway routes /.well-known/jwks.json
// to auth-service as is.
app.route("/.well-known", keys);

// Service-to-service routes, outside PUBLIC_URL: the gateway never routes
// them, only the Docker network reaches them.
app.route("/internal", internal);

// Public contract of auth-service, aggregated by the gateway on /api/docs.
// OpenAPI 3.1 to stay compatible with doc/api/v0/auth.openapi.yaml.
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
