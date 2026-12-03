const databaseUrl = process.env["DATABASE_URL"];
if (!databaseUrl) {
  console.error("missing required environment variable: DATABASE_URL");
  process.exit(1);
}

export const DATABASE_URL: string = databaseUrl;
export const PORT = Number(process.env["PORT"] ?? 8080);
