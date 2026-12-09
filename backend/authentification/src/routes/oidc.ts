import { createRoute, z } from "@hono/zod-openapi";
import { OIDC_REDIRECT_URIS } from "../lib/env.js";
import { oidcProvider } from "../lib/oidc.js";
import { startOidcLogin } from "../lib/oidc-login.js";
import { createRouter } from "../lib/openapi.js";
import { problem, problemResponse } from "../lib/problem.js";

// ── Schemas ─────────────────────────────────────────────────────────────

const ProviderParamSchema = z.object({
  provider: z.enum(["google"]).openapi({
    param: { name: "provider", in: "path" },
    description:
      "OIDC identity provider. `microsoft` will be added after the MVP.",
  }),
});

const StartQuerySchema = z.object({
  redirectUri: z.string().max(2048).openapi({
    description:
      "Where to send the user back. Must be in the allowlist: `http://localhost:8081/auth/callback` (web), `area://auth/callback` (mobile).",
  }),
  state: z.string().min(16).max(128).openapi({
    description:
      "Opaque value from the client, returned as is (CSRF protection).",
  }),
  codeChallenge: z
    .string()
    .regex(/^[A-Za-z0-9_-]{43}$/)
    .openapi({
      description: "BASE64URL(SHA256(codeVerifier)), without padding.",
    }),
  codeChallengeMethod: z.literal("S256"),
});

// ── Routes ──────────────────────────────────────────────────────────────

const startRoute = createRoute({
  method: "get",
  path: "/oidc/{provider}/start",
  operationId: "startOidcLogin",
  summary: "Start an OIDC login (browser navigation)",
  description:
    "Opened by the browser (web) or a custom tab (mobile), not by `fetch`. The client generates its own PKCE pair and `state`, then navigates here. auth-service stores the request, runs its own code flow + PKCE with the provider, and redirects to the provider.",
  tags: ["oidc"],
  security: [],
  request: { params: ProviderParamSchema, query: StartQuerySchema },
  responses: {
    302: {
      description: "Redirect to the provider's authorization page.",
      headers: z.object({ Location: z.string() }),
    },
    404: problemResponse(
      "`PROVIDER_NOT_CONFIGURED`: login with this provider is disabled on this server.",
    ),
    422: problemResponse(
      "`VALIDATION_FAILED`, or `REDIRECT_URI_NOT_ALLOWED` when `redirectUri` is not in the allowlist.",
    ),
  },
});

// ── Router ──────────────────────────────────────────────────────────────

export const oidc = createRouter()
  // [GET] /oidc/{provider}/start
  .openapi(startRoute, async (c) => {
    const { provider: name } = c.req.valid("param");
    const query = c.req.valid("query");

    const provider = oidcProvider(name);
    if (!provider) {
      return problem(c, 404, {
        title: "OIDC provider not configured",
        code: "PROVIDER_NOT_CONFIGURED",
      });
    }
    // Exact match: no prefix or pattern, so no open redirect.
    if (!OIDC_REDIRECT_URIS.includes(query.redirectUri)) {
      return problem(c, 422, {
        title: "Redirect URI not allowed",
        code: "REDIRECT_URI_NOT_ALLOWED",
        errors: [
          {
            location: "query.redirectUri",
            code: "NOT_ALLOWED",
            message: "not in the allowlist of client redirect URIs",
            value: query.redirectUri,
          },
        ],
      });
    }

    const url = await startOidcLogin(name, provider, query);
    return c.redirect(url.href, 302);
  });
