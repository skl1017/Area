import { createRoute, z } from "@hono/zod-openapi";
import { toUserDTO } from "../dto/UserDTO.js";
import { RECENT_LOGIN_S, deleteAccount } from "../lib/account-deletion.js";
import { createLocalUser, findUserByEmail } from "../lib/accounts.js";
import { PUBLIC_BASE_PATH } from "../lib/env.js";
import { createRouter } from "../lib/openapi.js";
import { hashPassword } from "../lib/password.js";
import { problem, problemResponse } from "../lib/problem.js";
import {
  consumeVerificationToken,
  sendVerification,
} from "../lib/verification.js";
import { requireUser } from "../middleware/require-user.js";
import type { AppEnv } from "../types.js";

// ── Schemas ─────────────────────────────────────────────────────────────

const LocaleSchema = z.enum(["fr", "en"]).openapi("Locale");

const EmailSchema = z.email().max(254);

const RegisterSchema = z
  .strictObject({
    email: EmailSchema,
    password: z.string().min(12).max(128).openapi({ writeOnly: true }),
    locale: LocaleSchema.optional().openapi({
      description: "Language of the e-mails. Defaults to `fr`.",
    }),
  })
  .openapi("RegisterInput");

const VerifyEmailSchema = z
  .strictObject({ token: z.string().min(1).max(256) })
  .openapi("VerifyEmailInput");

const ResendSchema = z
  .strictObject({ email: EmailSchema })
  .openapi("ResendInput");

const IdentitySchema = z
  .strictObject({
    provider: z.string().openapi({ example: "google" }),
    email: z.email(),
    linkedAt: z.iso.datetime(),
  })
  .openapi("Identity");

export const UserSchema = z
  .strictObject({
    id: z.uuid().openapi({ description: "UUIDv7, also the JWT `sub`." }),
    email: z.email(),
    emailVerified: z.boolean(),
    locale: LocaleSchema,
    identities: z.array(IdentitySchema).openapi({
      description: "Linked OIDC identities. Empty for a local-only account.",
    }),
    createdAt: z.iso.datetime(),
  })
  .openapi("User");

// ── Routes ──────────────────────────────────────────────────────────────

const registerRoute = createRoute({
  method: "post",
  path: "/register",
  operationId: "register",
  summary: "Create a local account and send the confirmation e-mail",
  description:
    "The password is hashed with Argon2id. The account cannot log in until the e-mail address is confirmed (link valid 24 h, single use).",
  tags: ["account"],
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: RegisterSchema } },
    },
  },
  responses: {
    201: {
      description: "Account created, confirmation e-mail sent.",
      headers: z.object({
        Location: z
          .string()
          .openapi({ description: "`/api/v1/auth/me` of the new account." }),
      }),
      content: { "application/json": { schema: UserSchema } },
    },
    409: problemResponse(
      "`EMAIL_TAKEN`: an account already uses this e-mail address.",
    ),
    422: problemResponse("`VALIDATION_FAILED`"),
  },
});

const verifyEmailRoute = createRoute({
  method: "post",
  path: "/verify-email",
  operationId: "verifyEmail",
  summary: "Confirm an e-mail address with the token from the e-mail",
  description:
    "The e-mail links to the web client (`/verify-email?token=…`), which calls this endpoint. A token is single use.",
  tags: ["account"],
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: VerifyEmailSchema } },
    },
  },
  responses: {
    204: { description: "E-mail address confirmed." },
    400: problemResponse(
      "`INVALID_TOKEN`: unknown, expired or already used token.",
    ),
    422: problemResponse("`VALIDATION_FAILED`"),
  },
});

const resendRoute = createRoute({
  method: "post",
  path: "/verify-email/resend",
  operationId: "resendVerificationEmail",
  summary: "Send a new confirmation e-mail",
  description:
    "Always answers 202, whether or not the address exists or is already confirmed, so that it cannot be used to discover accounts.",
  tags: ["account"],
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: ResendSchema } },
    },
  },
  responses: {
    202: { description: "Request accepted." },
    422: problemResponse("`VALIDATION_FAILED`"),
  },
});

const deleteMeRoute = createRoute({
  method: "delete",
  path: "/me",
  tags: ["account"],
  operationId: "deleteMe",
  middleware: [requireUser] as const,
  summary: "Delete the current account and all its data",
  description:
    "Deletes the account at once and publishes `user.deleted`: every other service purges the user's data. Needs an access token issued less than 5 minutes ago.",
  responses: {
    204: { description: "Account deleted. The client drops its tokens." },
    401: problemResponse("`UNAUTHORIZED`"),
    403: problemResponse(
      "`REAUTH_REQUIRED`: the access token was issued more than 5 minutes ago.",
    ),
  },
});

// ── Router ──────────────────────────────────────────────────────────────

export const account = createRouter<AppEnv>()
  // [POST] /register
  .openapi(registerRoute, async (c) => {
    const { email, password, locale } = c.req.valid("json");
    const user = await createLocalUser({
      email,
      passwordHash: await hashPassword(password),
      locale,
    });
    if (!user) {
      return problem(c, 409, {
        title: "E-mail address already used",
        code: "EMAIL_TAKEN",
      });
    }
    await sendVerification(user);
    c.header("Location", `${PUBLIC_BASE_PATH}/me`);
    return c.json(toUserDTO(user, []), 201);
  })

  // [POST] /verify-email
  .openapi(verifyEmailRoute, async (c) => {
    const { token } = c.req.valid("json");
    if (!(await consumeVerificationToken(token))) {
      return problem(c, 400, { title: "Invalid token", code: "INVALID_TOKEN" });
    }
    return c.body(null, 204);
  })

  // [POST] /verify-email/resend
  .openapi(resendRoute, async (c) => {
    const { email } = c.req.valid("json");
    const user = await findUserByEmail(email);
    if (user && user.emailVerifiedAt === null) await sendVerification(user);
    return c.body(null, 202);
  })

  // [DELETE] /me
  .openapi(deleteMeRoute, async (c) => {
    const claims = c.var.user;
    if (Date.now() / 1000 - claims.issuedAt > RECENT_LOGIN_S) {
      return problem(c, 403, {
        title: "Recent login required",
        code: "REAUTH_REQUIRED",
      });
    }
    // Already deleted: its tokens no longer authenticate anyone.
    if (!(await deleteAccount(claims.userId))) {
      return problem(c, 401, { title: "Unauthorized", code: "UNAUTHORIZED" });
    }
    return c.body(null, 204);
  });
