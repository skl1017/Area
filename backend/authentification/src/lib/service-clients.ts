import { timingSafeEqual } from "node:crypto";
import { WORKER_CLIENT_SECRET_SHA256 } from "./env.js";
import { hashOpaqueToken } from "./opaque-token.js";

// The AREA services that may get a service token (OAuth2 client_credentials).
// What a client may ask for is not a secret and lives here; its secret hash
// comes from the environment. A client without a hash is disabled.

export type ServiceClient = {
  id: string;
  secretHash: string | null;
  // Audience (target service) → scopes the client may ask for on it.
  grants: Readonly<Record<string, readonly string[]>>;
};

const CLIENTS: readonly ServiceClient[] = [
  {
    id: "worker",
    secretHash: WORKER_CLIENT_SECRET_SHA256,
    grants: {
      "connector-service": ["credentials:read"],
      "workflow-service": ["workflows:read"],
    },
  },
];

// Compared against when the client is unknown or disabled, so that every
// failure costs the same hash and comparison.
const NO_HASH = "0".repeat(64);

function parseBasic(
  authorization: string | undefined,
): { id: string; secret: string } | null {
  const match = authorization?.match(/^Basic\s+([A-Za-z0-9+/=]+)$/i);
  if (!match?.[1]) return null;
  const decoded = Buffer.from(match[1], "base64").toString("utf8");
  const colon = decoded.indexOf(":");
  if (colon <= 0) return null;
  // RFC 6749 §2.3.1: both parts are form-urlencoded before Basic encoding.
  try {
    return {
      id: decodeURIComponent(decoded.slice(0, colon).replaceAll("+", " ")),
      secret: decodeURIComponent(decoded.slice(colon + 1).replaceAll("+", " ")),
    };
  } catch {
    return null;
  }
}

// The client of an `Authorization: Basic` header, or null when the header is
// missing or malformed, the client unknown or disabled, or the secret wrong.
export function authenticateClient(
  authorization: string | undefined,
): ServiceClient | null {
  const credentials = parseBasic(authorization);
  if (!credentials) return null;
  const client = CLIENTS.find((c) => c.id === credentials.id);
  const expected = Buffer.from(client?.secretHash ?? NO_HASH, "hex");
  const received = Buffer.from(hashOpaqueToken(credentials.secret), "hex");
  const match = timingSafeEqual(expected, received);
  return client?.secretHash && match ? client : null;
}

export type GrantCheck = "OK" | "INVALID_TARGET" | "INVALID_SCOPE";

// Whether the client may get a token for this audience with these scopes.
export function checkGrant(
  client: ServiceClient,
  audience: string,
  scopes: readonly string[],
): GrantCheck {
  const allowed = client.grants[audience];
  if (!allowed) return "INVALID_TARGET";
  if (scopes.length === 0 || !scopes.every((s) => allowed.includes(s))) {
    return "INVALID_SCOPE";
  }
  return "OK";
}
