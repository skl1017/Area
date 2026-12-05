import { log } from "./logger.js";

// The only file that reads process.env: every variable is exported typed,
// and a missing or invalid one stops the process at startup.

function fail(name: string, reason: string): never {
  log("invalid environment variable", { name, reason }, "error");
  process.exit(1);
}

const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) fail("DATABASE_URL", "missing");

// Public base URL of the app (the gateway), scheme, host and port included,
// without trailing slash: "http://localhost:8080", "https://area.example.com".
function parsePublicUrl(raw: string): string {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    fail("PUBLIC_URL", "not a URL");
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") {
    fail("PUBLIC_URL", "scheme must be http or https");
  }
  if (url.pathname !== "/" || url.search || url.hash) {
    fail("PUBLIC_URL", "must be an origin, without path, query or fragment");
  }
  return url.origin;
}

export const DATABASE_URL: string = databaseUrl;
export const PORT: number = Number(process.env["PORT"] ?? 8080);
export const PUBLIC_URL: string = parsePublicUrl(
  process.env["PUBLIC_URL"] ?? "http://localhost:8080",
);
