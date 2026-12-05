# Hono — Mandatory Rules

## No Extracted Handler Functions

A handler is always an inline anonymous function inside `.openapi()`. Extracting it into a named function breaks type inference for validated input, typed responses and context variables.

```typescript
// FORBIDDEN — extracted named function passed by reference
function handleListItems(c) { ... }
createRouter().openapi(listItemsRoute, handleListItems)

// CORRECT
createRouter().openapi(listItemsRoute, async (c) => { ... })
```

See `openapi.md` for the full route pattern, required for all routes.

## Route Modules via `app.route()`

Each domain lives in its own file in `src/routes/` and exports a router built with `createRouter()`. `src/index.ts` only wires: mounts, OpenAPI document, `notFound`, `onError`, server and graceful shutdown. No business logic there.

```typescript
// src/routes/health.ts
export const health = createRouter().openapi(live, ...).openapi(ready, ...)

// src/index.ts
app.route("/health", health)
```

## `createMiddleware()` for All Reusable Middleware

A middleware defined outside an inline `app.use()` call lives in `src/middleware/<name>.ts`, one concern per file, and uses `createMiddleware()` from `hono/factory` so that `c.var` stays typed.

```typescript
import { createMiddleware } from "hono/factory";
import type { AppEnv } from "../types.js";

export const myMiddleware = createMiddleware<AppEnv>(async (c, next) => {
  // ...
  await next();
});
```

## Typed Context Variables

Context variables are declared once in `src/types.ts` (`AppEnv = { Variables: ... }`) and passed as the generic of every router and middleware that reads them. Make `createRouter()` generic when the first variable appears; never bypass it with `new OpenAPIHono()`.

Never use `c.set` / `c.get` / `c.var` without that generic in scope.

## Validation — Never Manual

Request input is validated by the `createRoute()` request schemas only. The handler reads parsed values with `c.req.valid("param" | "query" | "header" | "cookie" | "json")`.

Never call `c.req.json()`, `c.req.param()` or `c.req.query()` for validated input, and never validate by hand inside a handler. `@hono/zod-validator` is not used.

## Errors — `application/problem+json`

Every error is an RFC 9457 Problem built with `problem()` from `src/lib/problem.ts`. Handlers and middleware **return** it.

```typescript
return problem(c, 404, { title: "Not Found", code: "NOT_FOUND" });
```

- `code` is `UPPER_SNAKE_CASE`; `type` and `status` are filled by `problem()`.
- Never return `c.json({ error })` or any other error shape.
- Do not throw `HTTPException`: the global `onError` answers 500 to anything thrown.
- Validation failures are already answered (422 `VALIDATION_FAILED`) by the `defaultHook` of `createRouter()`; do not redo it per route.
- Never put a secret (password, token) in `detail` or `errors[].value`.

## HEAD Requests

Never define dedicated HEAD routes. Hono converts HEAD to GET and strips the body.
