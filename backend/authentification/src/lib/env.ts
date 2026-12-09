import { log } from "./logger.js";

// The only file that reads process.env: every variable is exported typed,
// and a missing or invalid one stops the process at startup.

function fail(name: string, reason: string): never {
  log("invalid environment variable", { name, reason }, "error");
  process.exit(1);
}

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) fail("DATABASE_URL", "missing");

function parseHttpUrl(name: string, raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail(name, "not a URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    fail(name, "scheme must be http or https");
  }
  return url;
}

// Public URL of the service behind the gateway, scheme, host, port and path
// prefix included: "http://localhost:8080/api/v1/auth". Its origin is
// announced in the OpenAPI spec, its path prefixes the public routes.
function parsePublicUrl(raw: string): URL {
  const url = parseHttpUrl("PUBLIC_URL", raw);
  if (url.search || url.hash) {
    fail("PUBLIC_URL", "must not have a query or fragment");
  }
  return url;
}

const publicUrl = parsePublicUrl(
  process.env["PUBLIC_URL"] ?? "http://localhost:8080/api/v1/auth",
);

// Base URL of the web client: the confirmation e-mail links to
// `${WEB_URL}/verify-email?token=…`.
const webUrl = parseHttpUrl(
  "WEB_URL",
  process.env["WEB_URL"] ?? "http://localhost:8081",
);

export const DATABASE_URL: string = databaseUrl;
export const PORT: number = Number(process.env["PORT"] ?? 8080);
// "http://localhost:8080"
export const PUBLIC_ORIGIN: string = publicUrl.origin;
// "/api/v1/auth", or "" when PUBLIC_URL has no path
export const PUBLIC_BASE_PATH: string = publicUrl.pathname.replace(/\/+$/, "");
// "http://localhost:8081", without trailing slash
export const WEB_URL: string = webUrl.href.replace(/\/+$/, "");
// SMTP server, e.g. "smtp://mailpit:1025". Empty: e-mails are logged instead
// of being sent (local runs without Compose, tests).
export const SMTP_URL: string = process.env["SMTP_URL"] ?? "";
export const MAIL_FROM: string =
  process.env["MAIL_FROM"] ?? "AREA <no-reply@area.local>";
// PKCS#8 PEM file of the Ed25519 key that signs access tokens (Docker
// secret). Empty: an ephemeral key is generated at startup (development only,
// tokens die with the process). Key rotation and the JWKS come with T034.
export const JWT_PRIVATE_KEY_FILE: string =
  process.env["JWT_PRIVATE_KEY_FILE"] ?? "";

// ── OIDC ────────────────────────────────────────────────────────────────

// Compose passes "" for an unset variable: treat it as absent.
function optional(name: string): string | undefined {
  const value = process.env[name];
  return value ? value : undefined;
}

export type OidcClientConfig = {
  // Fixed per provider: it must equal the `iss` claim of the ID tokens.
  issuer: string;
  clientId: string;
  clientSecret: string;
};

// Both credentials or none: none disables the provider, one alone is a
// configuration mistake.
function parseOidcClient(
  prefix: string,
  issuer: string,
): OidcClientConfig | null {
  const clientId = optional(`${prefix}_CLIENT_ID`);
  const clientSecret = optional(`${prefix}_CLIENT_SECRET`);
  if (!clientId && !clientSecret) {
    log(
      `${prefix}_CLIENT_ID and ${prefix}_CLIENT_SECRET empty: login with this provider is disabled`,
      {},
      "warn",
    );
    return null;
  }
  if (!clientId)
    fail(`${prefix}_CLIENT_ID`, `missing while ${prefix}_CLIENT_SECRET is set`);
  if (!clientSecret)
    fail(`${prefix}_CLIENT_SECRET`, `missing while ${prefix}_CLIENT_ID is set`);
  return { issuer, clientId, clientSecret };
}

// Comma-separated allowlist of client redirect URIs, compared as exact
// strings. Custom schemes are allowed for the mobile app.
function parseRedirectUris(raw: string): readonly string[] {
  const uris = raw
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);
  if (uris.length === 0) fail("OIDC_REDIRECT_URIS", "empty list");
  for (const uri of uris) {
    let url: URL;
    try {
      url = new URL(uri);
    } catch {
      fail("OIDC_REDIRECT_URIS", `not a URL: ${uri}`);
    }
    if (url.hash) fail("OIDC_REDIRECT_URIS", `fragment not allowed: ${uri}`);
  }
  return uris;
}

export const GOOGLE: OidcClientConfig | null = parseOidcClient(
  "GOOGLE",
  "https://accounts.google.com",
);
// Where the auth-service may send the user back after an OIDC login: the
// web client's callback page and the mobile deep link by default.
export const OIDC_REDIRECT_URIS: readonly string[] = parseRedirectUris(
  optional("OIDC_REDIRECT_URIS") ??
    `${WEB_URL}/auth/callback,area://auth/callback`,
);
