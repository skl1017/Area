import { createRoute, z } from "@hono/zod-openapi";
import { createRouter } from "../lib/openapi.js";
import { publicKeys } from "../lib/signing-key.js";

// ── Schemas ─────────────────────────────────────────────────────────────

const JwkSchema = z
  .strictObject({
    kty: z.literal("OKP"),
    crv: z.literal("Ed25519"),
    x: z.string().openapi({ description: "Public key, base64url." }),
    kid: z.string(),
    alg: z.literal("EdDSA"),
    use: z.literal("sig"),
  })
  .openapi("Jwk");

const JwksSchema = z.strictObject({ keys: z.array(JwkSchema) }).openapi("Jwks");

// ── Routes ──────────────────────────────────────────────────────────────

const jwksRoute = createRoute({
  method: "get",
  path: "/jwks.json",
  operationId: "getJwks",
  summary: "Public keys used to verify AREA JWTs",
  description:
    "Contains the active key and the keys being retired. Services cache it 10 minutes and reload it at most once a minute when a `kid` is unknown.",
  tags: ["keys"],
  security: [],
  responses: {
    200: {
      description: "JSON Web Key Set.",
      headers: z.object({
        "Cache-Control": z.string().openapi({ example: "public, max-age=600" }),
      }),
      content: { "application/json": { schema: JwksSchema } },
    },
  },
});

// ── Router ──────────────────────────────────────────────────────────────

export const keys = createRouter()
  // [GET] /jwks.json
  .openapi(jwksRoute, (c) => {
    c.header("Cache-Control", "public, max-age=600");
    return c.json({ keys: publicKeys }, 200);
  });
