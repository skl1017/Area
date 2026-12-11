import { pgEnum } from "drizzle-orm/pg-core";

export const locale = pgEnum("locale", ["fr", "en"]);
// Carried by the `role` claim of access tokens. Granted by SQL only.
export const userRole = pgEnum("user_role", ["user", "admin"]);
const OIDC_PROVIDERS = ["google", "microsoft"] as const;
export const oidcProvider = pgEnum("oidc_provider", OIDC_PROVIDERS);
export const accountProvider = pgEnum("account_provider", [
  "local",
  ...OIDC_PROVIDERS,
]);
