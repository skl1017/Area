# OpenAPI — Mandatory Rules

All routes use `@hono/zod-openapi`. The OpenAPI document is generated from the code and must stay compatible with the contract in `doc/api/v0/auth.openapi.yaml` (conventions: `doc/api/README.md`).

---

## Hard Constraints

- **Every route uses `createRoute()` and is registered with `.openapi()`.** Direct `app.get()` / `app.post()` for API routes is forbidden; the Swagger UI mount is not an API route.
- **Routers are built with `createRouter()` from `src/lib/openapi.ts`**, never `new OpenAPIHono()` or `new Hono()`: it carries the validation error format.
- **One domain, one file.** Split only when a schema is imported by another domain.
- **Every `.openapi()` call is preceded by a `// [METHOD] /path` comment.**
- **Handlers are inline anonymous functions.**
- The spec and the Swagger UI are registered once, in `src/index.ts` (see below).

---

## Spec and Swagger UI

`src/index.ts` assembles the root app and registers the spec and UI endpoints:

```typescript
import { swaggerUI } from "@hono/swagger-ui";
import { PUBLIC_BASE_PATH, PUBLIC_ORIGIN } from "./lib/env.js";
import { createRouter } from "./lib/openapi.js";

const app = createRouter();

app.route("/health", health);
// …other domain routers

// Under the path of PUBLIC_URL: the gateway forwards that prefix as is.
// Never hardcode that prefix.
app.doc31(`${PUBLIC_BASE_PATH}/doc`, {
  openapi: "3.1.0",
  info: { title: "AREA auth-service", version: "0.1.0" },
  servers: [{ url: PUBLIC_ORIGIN }],
});
app.get(
  `${PUBLIC_BASE_PATH}/ui`,
  swaggerUI({ url: `${PUBLIC_BASE_PATH}/doc` }),
);
```

---

## File Order

Within `src/routes/<domain>.ts`:

1. **Zod schemas**, named, exported only if another file imports them
2. **`createRoute()` declarations**, one `const {action}Route` per route
3. **Router**: `export const {domain} = createRouter()` with chained `.openapi()` calls

---

## Schemas

Import `z` from `@hono/zod-openapi`. Declare every schema as a named variable above `createRoute()`, never inline. Give the public ones the component name used in the contract with `.openapi("Name")`.

---

## `createRoute()`

- `path` uses `{param}`, not `:param`.
- Public routes declare `operationId`, `summary` and `tags` as in the contract (clients are generated from it).
- Routes the gateway never exposes (`/health/*`, `/internal/*`) set `hide: true`.
- Declare only the responses the route can actually return, including 422 when it validates input.
- Error responses are declared with `problemResponse("...")` from `src/lib/problem.ts`; the description names the `code`.

---

## Canonical Example

```typescript
// src/routes/account.ts
import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "../lib/openapi.js";
import { problem, problemResponse } from "../lib/problem.js";
import { consumeVerificationToken } from "../lib/verification.js";

// ── Schemas ─────────────────────────────────────────────────────────────

const VerifyEmailSchema = z
  .object({ token: z.string().min(1) })
  .openapi("VerifyEmailInput");

// ── Routes ──────────────────────────────────────────────────────────────

const verifyEmailRoute = createRoute({
  method: "post",
  path: "/verify-email",
  operationId: "verifyEmail",
  summary: "Confirm an e-mail address with the token from the e-mail",
  tags: ["account"],
  security: [],
  request: {
    body: {
      required: true,
      content: { "application/json": { schema: VerifyEmailSchema } },
    },
  },
  responses: {
    204: { description: "E-mail address confirmed" },
    400: problemResponse("`INVALID_TOKEN`: unknown, used or expired token"),
    422: problemResponse("`VALIDATION_FAILED`"),
  },
});

// ── Router ──────────────────────────────────────────────────────────────

export const account = createRouter()
  // [POST] /verify-email
  .openapi(verifyEmailRoute, async (c) => {
    const { token } = c.req.valid("json");
    if (!(await consumeVerificationToken(token))) {
      return problem(c, 400, { title: "Invalid token", code: "INVALID_TOKEN" });
    }
    return c.body(null, 204);
  });
```

Mounted in `src/index.ts` with `app.route("/api/v1/auth", account)`.

Middleware is attached per route with the `middleware` property of `createRoute()` (`[myMiddleware] as const`), or with `router.use()` before the `.openapi()` calls.
