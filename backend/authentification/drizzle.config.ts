import { defineConfig } from "drizzle-kit";

// Used by `npm run db:generate` only: generating migrations needs no database.
// They are applied at startup by src/db/migrate.ts.
export default defineConfig({
  dialect: "postgresql",
  schema: ["./src/db/enums.ts", "./src/db/schema.ts"],
  out: "./drizzle",
  casing: "snake_case",
});
