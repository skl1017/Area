import { z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { ContentfulStatusCode } from "hono/utils/http-status";
import type { ZodError } from "zod";

// RFC 9457 Problem Details with the AREA extensions `code` and `errors`,
// matching the `Problem` / `ProblemError` schemas of doc/api/v0.

export const PROBLEM_CONTENT_TYPE = "application/problem+json";

const CODE_PATTERN = /^[A-Z][A-Z0-9_]*$/;

export const ProblemErrorSchema = z
  .object({
    location: z.string().openapi({
      description: "Path of the faulty value, e.g. `body.password`.",
      example: "body.email",
    }),
    code: z.string().regex(CODE_PATTERN),
    message: z.string(),
    value: z
      .unknown()
      .optional()
      .openapi({ description: "The faulty value, omitted for secrets." }),
  })
  .openapi("ProblemError");

export const ProblemSchema = z
  .object({
    type: z.string().openapi({
      description: "`/problems/<code in kebab-case>`.",
      example: "/problems/validation-failed",
    }),
    title: z.string(),
    status: z.number().int(),
    detail: z.string().optional(),
    instance: z.string().optional(),
    code: z
      .string()
      .regex(CODE_PATTERN)
      .openapi({ example: "VALIDATION_FAILED" }),
    errors: z.array(ProblemErrorSchema).optional(),
  })
  .openapi("Problem");

export type Problem = z.infer<typeof ProblemSchema>;
export type ProblemError = z.infer<typeof ProblemErrorSchema>;

export type ProblemResponse = {
  description: string;
  content: { [PROBLEM_CONTENT_TYPE]: { schema: typeof ProblemSchema } };
};

// Response entry for createRoute: `responses: { 404: problemResponse("…") }`.
export function problemResponse(description: string): ProblemResponse {
  return {
    description,
    content: { [PROBLEM_CONTENT_TYPE]: { schema: ProblemSchema } },
  };
}

// Returns a typed response so that handlers of routes that also declare
// JSON responses still type-check against their declared statuses.
export function problem<S extends ContentfulStatusCode>(
  c: Context,
  status: S,
  body: Omit<Problem, "type" | "status">,
) {
  const type = `/problems/${body.code.toLowerCase().replaceAll("_", "-")}`;
  const payload: Problem = { type, status, ...body };
  return c.json(payload, status, { "Content-Type": PROBLEM_CONTENT_TYPE });
}

// Validator targets are named after Hono's (`json`, `query`, `param`…);
// the contract names the request body `body`.
const LOCATION_PREFIX: Record<string, string> = { json: "body", form: "body" };

export function toProblemErrors(
  target: string,
  error: ZodError,
): ProblemError[] {
  const prefix = LOCATION_PREFIX[target] ?? target;
  return error.issues.map((issue) => ({
    location: [prefix, ...issue.path.map(String)].join("."),
    code: issue.code.toUpperCase(),
    message: issue.message,
  }));
}
