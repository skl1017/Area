import { createRoute, z } from "@hono/zod-openapi";
import { resolveOidcUser } from "../lib/accounts.js";
import { OIDC_REDIRECT_URIS } from "../lib/env.js";
import { log } from "../lib/logger.js";
import { oidcProvider, type OidcIdentity } from "../lib/oidc.js";
import {
  consumeAuthorizationCode,
  consumeLoginRequest,
  createAuthorizationCode,
  startOidcLogin,
} from "../lib/oidc-login.js";
import { createRouter } from "../lib/openapi.js";
import { problem, problemResponse } from "../lib/problem.js";
import { issueTokenPair } from "../lib/tokens.js";
import { NoStoreHeaders, TokenPairSchema } from "./session.js";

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

const CallbackQuerySchema = z.object({
  code: z.string().optional(),
  state: z.string(),
  error: z
    .string()
    .optional()
    .openapi({ description: "Set by the provider when the user refuses." }),
});

const OidcTokenSchema = z
  .strictObject({
    code: z.string().min(1).max(256),
    codeVerifier: z
      .string()
      .regex(/^[A-Za-z0-9._~-]{43,128}$/)
      .openapi({ description: "PKCE verifier (RFC 7636).", writeOnly: true }),
    redirectUri: z
      .string()
      .max(2048)
      .openapi({ description: "Same value as in `start`." }),
  })
  .openapi("OidcTokenInput");

type ClientError =
  | "access_denied"
  | "account_link_required"
  | "email_not_verified"
  | "server_error";

function clientRedirect(
  redirectUri: string,
  params:
    { code: string; state: string } | { error: ClientError; state: string },
): string {
  const url = new URL(redirectUri);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url.href;
}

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

const callbackRoute = createRoute({
  method: "get",
  path: "/oidc/{provider}/callback",
  operationId: "oidcCallback",
  summary: "Provider callback (called by the provider, not by clients)",
  description:
    "auth-service checks `state` and `nonce`, exchanges the code with its PKCE verifier, then finds, links or creates the user. It redirects to the client's `redirectUri` with either `?code=<area code>&state=<client state>` (code single use, valid 60 s) or `?error=<error>&state=<client state>`, where `error` is one of `access_denied`, `account_link_required`, `email_not_verified`, `server_error`.",
  tags: ["oidc"],
  security: [],
  request: { params: ProviderParamSchema, query: CallbackQuerySchema },
  responses: {
    302: {
      description:
        "Redirect to the client's `redirectUri`, with `code` or `error`.",
      headers: z.object({ Location: z.string() }),
    },
    400: problemResponse(
      "`INVALID_STATE`: unknown, expired or already used `state`. The client's `redirectUri` is unknown, so there is no redirect.",
    ),
    422: problemResponse("`VALIDATION_FAILED`"),
  },
});

const tokenRoute = createRoute({
  method: "post",
  path: "/oidc/token",
  operationId: "exchangeOidcCode",
  summary: "Exchange the AREA code returned to the client for a token pair",
  tags: ["oidc"],
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: OidcTokenSchema } },
    },
  },
  responses: {
    200: {
      description: "Logged in.",
      headers: NoStoreHeaders,
      content: { "application/json": { schema: TokenPairSchema } },
    },
    400: problemResponse(
      "`INVALID_GRANT`: unknown, expired or used code, wrong verifier, or different `redirectUri`.",
    ),
    422: problemResponse("`VALIDATION_FAILED`"),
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
  })
  // [GET] /oidc/{provider}/callback
  .openapi(callbackRoute, async (c) => {
    const { provider: name } = c.req.valid("param");
    const query = c.req.valid("query");

    const request = await consumeLoginRequest(name, query.state);
    if (!request) {
      return problem(c, 400, {
        title: "Invalid state",
        code: "INVALID_STATE",
      });
    }
    const back = (
      params: { code: string } | { error: ClientError },
    ): Response =>
      c.redirect(
        clientRedirect(request.clientRedirectUri, {
          ...params,
          state: request.clientState,
        }),
        302,
      );

    if (query.error !== undefined) {
      return back({
        error:
          query.error === "access_denied" ? "access_denied" : "server_error",
      });
    }
    const provider = oidcProvider(name);
    if (!provider || query.code === undefined) {
      return back({ error: "server_error" });
    }

    let identity: OidcIdentity;
    try {
      identity = await provider.exchange({
        // Raw query: Google adds parameters openid-client checks.
        callbackParams: new URL(c.req.url).searchParams,
        state: request.state,
        nonce: request.nonce,
        codeVerifier: request.codeVerifier,
      });
    } catch (err) {
      log(
        "OIDC code exchange failed",
        {
          provider: name,
          error: err instanceof Error ? err.message : String(err),
        },
        "warn",
      );
      return back({ error: "server_error" });
    }

    const resolution = await resolveOidcUser(name, identity);
    if ("error" in resolution) return back({ error: resolution.error });
    const { userId } = resolution;

    const code = await createAuthorizationCode({
      userId,
      redirectUri: request.clientRedirectUri,
      codeChallenge: request.clientCodeChallenge,
    });
    return back({ code });
  })
  // [POST] /oidc/token
  .openapi(tokenRoute, async (c) => {
    const userId = await consumeAuthorizationCode(c.req.valid("json"));
    if (!userId) {
      return problem(c, 400, { title: "Invalid grant", code: "INVALID_GRANT" });
    }
    c.header("Cache-Control", "no-store");
    return c.json(await issueTokenPair(userId), 200);
  });
