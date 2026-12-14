import { OpenAPIHono } from "@hono/zod-openapi";
import type { Env, ErrorHandler, NotFoundHandler } from "hono";
import { log } from "./logger.js";
import { problem, toProblemErrors } from "./problem.js";

// Every router of the service is built here so that request validation
// failures always answer 422 VALIDATION_FAILED in application/problem+json.
// E: context variables (`AppEnv` for routers that read `c.var`).
export function createRouter<E extends Env = Env>(): OpenAPIHono<E> {
  return new OpenAPIHono<E>({
    defaultHook: (result, c) => {
      if (!result.success) {
        return problem(c, 422, {
          title: "Request validation failed",
          code: "VALIDATION_FAILED",
          errors: toProblemErrors(result.target, result.error),
        });
      }
    },
  });
}

export const notFound: NotFoundHandler = (c) =>
  problem(c, 404, { title: "Not Found", code: "NOT_FOUND" });

export const onError: ErrorHandler = (err, c) => {
  log("unhandled error", { error: err.message }, "error");
  return problem(c, 500, { title: "Internal Server Error", code: "INTERNAL" });
};
