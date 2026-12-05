import { log } from "./logger.js";

// The only file that reads process.env: every variable is exported typed,
// and a missing or invalid one stops the process at startup.

function fail(name: string, reason: string): never {
  log("invalid environment variable", { name, reason }, "error");
  process.exit(1);
}

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) fail("DATABASE_URL", "missing");

// Public URL of the service behind the gateway, scheme, host, port and path
// prefix included: "http://localhost:8080/api/v1/auth". Its origin is
// announced in the OpenAPI spec, its path prefixes the public routes.
function parsePublicUrl(raw: string): URL {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail("PUBLIC_URL", "not a URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    fail("PUBLIC_URL", "scheme must be http or https");
  }
  if (url.search || url.hash) {
    fail("PUBLIC_URL", "must not have a query or fragment");
  }
  return url;
}

const publicUrl = parsePublicUrl(
  process.env["PUBLIC_URL"] ?? "http://localhost:8080/api/v1/auth",
);

export const DATABASE_URL: string = databaseUrl;
export const PORT: number = Number(process.env["PORT"] ?? 8080);
// "http://localhost:8080"
export const PUBLIC_ORIGIN: string = publicUrl.origin;
// "/api/v1/auth", or "" when PUBLIC_URL has no path
export const PUBLIC_BASE_PATH: string = publicUrl.pathname.replace(/\/+$/, "");
