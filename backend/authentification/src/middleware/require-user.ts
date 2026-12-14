import { createMiddleware } from "hono/factory";
import { verifyAccessToken } from "../lib/access-token.js";
import { problem } from "../lib/problem.js";
import type { AppEnv } from "../types.js";

// Requires a valid user access token (Authorization: Bearer) and exposes its
// claims as `c.var.user`. 401 UNAUTHORIZED otherwise.
export const requireUser = createMiddleware<AppEnv>(async (c, next) => {
  const claims = await verifyAccessToken(c.req.header("Authorization"));
  if (!claims) {
    return problem(c, 401, { title: "Unauthorized", code: "UNAUTHORIZED" });
  }
  c.set("user", claims);
  await next();
});
