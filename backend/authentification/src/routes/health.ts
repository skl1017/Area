import { createRoute, z } from "@hono/zod-openapi";
import { checkPostgres } from "../lib/health.js";
import { createRouter } from "../lib/openapi.js";

// ── Schemas ─────────────────────────────────────────────────────────────

const LiveSchema = z.object({ status: z.literal("ok") });

const ReadySchema = z.object({
  status: z.enum(["ok", "error"]),
  checks: z.record(z.string(), z.string()),
});

// ── Routes ──────────────────────────────────────────────────────────────

// The gateway never routes /health/*: these routes are hidden from the
// public OpenAPI document, but still declared and typed like the others.
const liveRoute = createRoute({
  method: "get",
  path: "/live",
  hide: true,
  responses: {
    200: {
      description: "Process is up",
      content: { "application/json": { schema: LiveSchema } },
    },
  },
});

const readyRoute = createRoute({
  method: "get",
  path: "/ready",
  hide: true,
  responses: {
    200: {
      description: "All dependencies are reachable",
      content: { "application/json": { schema: ReadySchema } },
    },
    503: {
      description: "At least one dependency is unreachable",
      content: { "application/json": { schema: ReadySchema } },
    },
  },
});

// ── Router ──────────────────────────────────────────────────────────────

export const health = createRouter()
  // [GET] /live
  .openapi(liveRoute, (c) => c.json({ status: "ok" as const }, 200))

  // [GET] /ready
  .openapi(readyRoute, async (c) => {
    const checks = { postgres: await checkPostgres() };
    const ok = Object.values(checks).every((v) => v === "ok");
    return ok
      ? c.json({ status: "ok" as const, checks }, 200)
      : c.json({ status: "error" as const, checks }, 503);
  });
