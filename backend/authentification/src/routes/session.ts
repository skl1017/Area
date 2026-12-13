import { createRoute, z } from "@hono/zod-openapi";
import { findLocalCredentials } from "../lib/accounts.js";
import {
  recordFailure,
  recordSuccess,
  retryAfterSeconds,
} from "../lib/login-throttle.js";
import { createRouter } from "../lib/openapi.js";
import { verifyPassword } from "../lib/password.js";
import {
  PROBLEM_CONTENT_TYPE,
  ProblemSchema,
  problem,
  problemResponse,
} from "../lib/problem.js";
import {
  revokeRefreshToken,
  rotateRefreshToken,
} from "../lib/refresh-tokens.js";
import { issueTokenPair } from "../lib/tokens.js";

// ── Schemas ─────────────────────────────────────────────────────────────

const LoginSchema = z
  .strictObject({
    email: z.email().max(254),
    password: z.string().min(1).max(128).openapi({ writeOnly: true }),
  })
  .openapi("LoginInput");

const RefreshSchema = z
  .strictObject({ refreshToken: z.string().min(1).max(512) })
  .openapi("RefreshInput");

export const TokenPairSchema = z
  .strictObject({
    accessToken: z
      .string()
      .openapi({ description: "EdDSA JWT, audience `area-api`." }),
    tokenType: z.literal("Bearer"),
    expiresIn: z.int().openapi({ description: "Seconds", example: 900 }),
    refreshToken: z.string(),
    refreshExpiresIn: z
      .int()
      .openapi({ description: "Seconds", example: 2592000 }),
  })
  .openapi("TokenPair");

// Responses carrying tokens are never cached (RFC 6749 §5.1).
export const NoStoreHeaders = z.object({
  "Cache-Control": z.literal("no-store"),
});

// ── Routes ──────────────────────────────────────────────────────────────

const loginRoute = createRoute({
  method: "post",
  path: "/login",
  operationId: "login",
  summary: "Log in with e-mail and password",
  tags: ["session"],
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: LoginSchema } },
    },
  },
  responses: {
    200: {
      description: "Logged in.",
      headers: NoStoreHeaders,
      content: { "application/json": { schema: TokenPairSchema } },
    },
    401: problemResponse(
      "`INVALID_CREDENTIALS`: unknown e-mail or wrong password (same answer for both).",
    ),
    403: problemResponse(
      "`EMAIL_NOT_VERIFIED`: the password is right but the e-mail address is not confirmed yet.",
    ),
    422: problemResponse("`VALIDATION_FAILED`"),
    429: {
      description:
        "`TOO_MANY_ATTEMPTS`: progressive slowdown after failed attempts.",
      headers: z.object({
        "Retry-After": z.int().min(1).openapi({
          description: "Seconds to wait before the next attempt.",
        }),
      }),
      content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemSchema } },
    },
  },
});

const refreshRoute = createRoute({
  method: "post",
  path: "/refresh",
  operationId: "refreshTokens",
  summary: "Exchange a refresh token for a new token pair",
  description:
    "The refresh token sent is revoked and replaced. Sending an already rotated token revokes the whole family (theft detection): the user must log in again.",
  tags: ["session"],
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: RefreshSchema } },
    },
  },
  responses: {
    200: {
      description: "New token pair.",
      headers: NoStoreHeaders,
      content: { "application/json": { schema: TokenPairSchema } },
    },
    401: problemResponse(
      "`INVALID_REFRESH_TOKEN`: unknown, expired, revoked or reused.",
    ),
    422: problemResponse("`VALIDATION_FAILED`"),
  },
});

const logoutRoute = createRoute({
  method: "post",
  path: "/logout",
  operationId: "logout",
  summary: "Revoke a refresh token and its family",
  description:
    "Always answers 204, even if the token is unknown or already revoked.",
  tags: ["session"],
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: RefreshSchema } },
    },
  },
  responses: {
    204: { description: "Logged out." },
    422: problemResponse("`VALIDATION_FAILED`"),
  },
});

// ── Router ──────────────────────────────────────────────────────────────

export const session = createRouter()
  // [POST] /login
  .openapi(loginRoute, async (c) => {
    const { email, password } = c.req.valid("json");

    const wait = retryAfterSeconds(email);
    if (wait > 0) {
      c.header("Retry-After", String(wait));
      return problem(c, 429, {
        title: "Too many attempts",
        code: "TOO_MANY_ATTEMPTS",
      });
    }

    const credentials = await findLocalCredentials(email);
    const valid = await verifyPassword(
      credentials?.passwordHash ?? null,
      password,
    );
    if (!credentials || !valid) {
      recordFailure(email);
      return problem(c, 401, {
        title: "Invalid credentials",
        code: "INVALID_CREDENTIALS",
      });
    }
    recordSuccess(email);

    if (credentials.user.emailVerifiedAt === null) {
      return problem(c, 403, {
        title: "E-mail address not verified",
        code: "EMAIL_NOT_VERIFIED",
      });
    }
    c.header("Cache-Control", "no-store");
    return c.json(await issueTokenPair(credentials.user.id), 200);
  })
  // [POST] /refresh
  .openapi(refreshRoute, async (c) => {
    const { refreshToken } = c.req.valid("json");
    const pair = await rotateRefreshToken(refreshToken);
    if (!pair) {
      return problem(c, 401, {
        title: "Invalid refresh token",
        code: "INVALID_REFRESH_TOKEN",
      });
    }
    c.header("Cache-Control", "no-store");
    return c.json(pair, 200);
  })

  // [POST] /logout
  .openapi(logoutRoute, async (c) => {
    const { refreshToken } = c.req.valid("json");
    await revokeRefreshToken(refreshToken);
    return c.body(null, 204);
  });
