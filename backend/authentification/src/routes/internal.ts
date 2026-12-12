import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "../lib/openapi.js";
import {
  PROBLEM_CONTENT_TYPE,
  ProblemSchema,
  problem,
  problemResponse,
} from "../lib/problem.js";
import { authenticateClient, checkGrant } from "../lib/service-clients.js";
import { SERVICE_TOKEN_TTL_S, signServiceToken } from "../lib/tokens.js";
import { NoStoreHeaders } from "./session.js";

// Routes for the other AREA services only: mounted outside PUBLIC_URL, never
// routed by the gateway, hidden from the public contract. Their contract is
// doc/api/internal/auth.openapi.yaml.

// ── Schemas ─────────────────────────────────────────────────────────────

// OAuth2 token request (RFC 6749 §4.4.2), form-encoded so that standard
// clients (golang.org/x/oauth2/clientcredentials) work as is.
const ServiceTokenRequestSchema = z.object({
  grant_type: z.literal("client_credentials"),
  audience: z.string().min(1).openapi({ example: "connector-service" }),
  scope: z
    .string()
    .min(1)
    .openapi({ description: "Space-separated.", example: "credentials:read" }),
});

const ClientAuthorizationSchema = z.object({
  authorization: z.string().optional().openapi({
    description: "`Basic base64(client_id:client_secret)` (RFC 6749 §2.3.1).",
  }),
});

const ServiceTokenSchema = z.strictObject({
  access_token: z.string().openapi({
    description: "EdDSA JWT: `sub` = `svc:<client_id>`, `aud`, `scope`.",
  }),
  token_type: z.literal("Bearer"),
  expires_in: z.int().openapi({ description: "Seconds", example: 300 }),
  scope: z.string(),
});

// ── Routes ──────────────────────────────────────────────────────────────

const serviceTokenRoute = createRoute({
  method: "post",
  path: "/oauth/token",
  operationId: "getServiceToken",
  summary: "Issue a service token (OAuth2 client_credentials)",
  tags: ["internal"],
  hide: true,
  request: {
    headers: ClientAuthorizationSchema,
    body: {
      required: true,
      content: {
        "application/x-www-form-urlencoded": {
          schema: ServiceTokenRequestSchema,
        },
      },
    },
  },
  responses: {
    200: {
      description: "Service token, valid 5 minutes, no refresh token.",
      headers: NoStoreHeaders,
      content: { "application/json": { schema: ServiceTokenSchema } },
    },
    400: problemResponse(
      "`INVALID_TARGET`: audience not allowed for this client. `INVALID_SCOPE`: a scope not allowed on this audience.",
    ),
    401: {
      description:
        "`INVALID_CLIENT`: missing or malformed credentials, unknown or disabled client, or wrong secret (same answer for all).",
      headers: z.object({ "WWW-Authenticate": z.literal("Basic") }),
      content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemSchema } },
    },
    422: problemResponse("`VALIDATION_FAILED`"),
  },
});

// ── Router ──────────────────────────────────────────────────────────────

export const internal = createRouter()
  // [POST] /oauth/token
  .openapi(serviceTokenRoute, async (c) => {
    const client = authenticateClient(c.req.valid("header").authorization);
    if (!client) {
      c.header("WWW-Authenticate", "Basic");
      return problem(c, 401, {
        title: "Invalid client",
        code: "INVALID_CLIENT",
      });
    }

    const { audience, scope } = c.req.valid("form");
    const scopes = [...new Set(scope.split(" ").filter(Boolean))];
    const grant = checkGrant(client, audience, scopes);
    if (grant === "INVALID_TARGET") {
      return problem(c, 400, {
        title: "Audience not allowed",
        code: "INVALID_TARGET",
      });
    }
    if (grant === "INVALID_SCOPE") {
      return problem(c, 400, {
        title: "Scope not allowed",
        code: "INVALID_SCOPE",
      });
    }

    c.header("Cache-Control", "no-store");
    return c.json(
      {
        access_token: await signServiceToken(client.id, audience, scopes),
        token_type: "Bearer" as const,
        expires_in: SERVICE_TOKEN_TTL_S,
        scope: scopes.join(" "),
      },
      200,
    );
  });
