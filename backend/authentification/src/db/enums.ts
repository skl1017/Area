import { pgEnum } from "drizzle-orm/pg-core";

export const locale = pgEnum("locale", ["fr", "en"]);
const OIDC_PROVIDERS = ["google", "microsoft"] as const;
export const oidcProvider = pgEnum("oidc_provider", OIDC_PROVIDERS);
export const accountProvider = pgEnum("account_provider", [
  "local",
  ...OIDC_PROVIDERS,
]);
export const signingKeyStatus = pgEnum("signing_key_status", [
  "active",
  "retiring",
  "retired",
]);
