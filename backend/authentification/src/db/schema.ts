import { sql } from "drizzle-orm";
import {
  check,
  index,
  jsonb,
  pgEnum,
  pgTable,
  text,
  timestamp,
  unique,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";
import { uuidv7 } from "../lib/uuid.js";

const tstz = () => timestamp({ withTimezone: true });
const createdAt = () => tstz().notNull().defaultNow();
const id = () => uuid().primaryKey().$defaultFn(uuidv7);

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

export const users = pgTable(
  "users",
  {
    id: id(),
    email: text().notNull(),
    emailVerifiedAt: tstz(),
    locale: locale().notNull().default("fr"),
    createdAt: createdAt(),
    updatedAt: tstz()
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [uniqueIndex("users_email_lower_key").on(sql`lower(${t.email})`)],
);

export const accounts = pgTable(
  "accounts",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    provider: accountProvider().notNull(),
    providerAccountId: text(),
    email: text(),
    passwordHash: text(),
    createdAt: createdAt(),
    updatedAt: tstz()
      .notNull()
      .defaultNow()
      .$onUpdate(() => new Date()),
  },
  (t) => [
    unique("accounts_user_id_provider_key").on(t.userId, t.provider),
    unique("accounts_provider_account_id_key").on(
      t.provider,
      t.providerAccountId,
    ),
    check(
      "accounts_credentials_match_provider",
      sql`case when ${t.provider} = 'local'
        then ${t.passwordHash} is not null and ${t.providerAccountId} is null and ${t.email} is null
        else ${t.passwordHash} is null and ${t.providerAccountId} is not null and ${t.email} is not null
      end`,
    ),
  ],
);

export const refreshTokens = pgTable(
  "refresh_tokens",
  {
    id: id(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    tokenHash: text().notNull().unique("refresh_tokens_token_hash_key"),
    familyId: uuid().notNull(),
    replacedBy: uuid(),
    expiresAt: tstz().notNull(),
    revokedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [
    index("refresh_tokens_family_id_idx").on(t.familyId),
    index("refresh_tokens_user_id_idx").on(t.userId),
  ],
);

export const emailVerificationTokens = pgTable(
  "email_verification_tokens",
  {
    tokenHash: text().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    expiresAt: tstz().notNull(),
    usedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [index("email_verification_tokens_user_id_idx").on(t.userId)],
);

export const oidcLoginRequests = pgTable("oidc_login_requests", {
  state: text().primaryKey(),
  provider: oidcProvider().notNull(),
  nonce: text().notNull(),
  codeVerifier: text().notNull(),
  clientRedirectUri: text().notNull(),
  clientState: text().notNull(),
  clientCodeChallenge: text().notNull(),
  expiresAt: tstz().notNull(),
  createdAt: createdAt(),
});

export const oidcAuthorizationCodes = pgTable(
  "oidc_authorization_codes",
  {
    codeHash: text().primaryKey(),
    userId: uuid()
      .notNull()
      .references(() => users.id, { onDelete: "cascade" }),
    redirectUri: text().notNull(),
    codeChallenge: text().notNull(),
    expiresAt: tstz().notNull(),
    usedAt: tstz(),
    createdAt: createdAt(),
  },
  (t) => [index("oidc_authorization_codes_user_id_idx").on(t.userId)],
);

export const serviceClients = pgTable("service_clients", {
  clientId: text().primaryKey(),
  secretHash: text().notNull(),
  allowedScopes: text()
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  allowedAudiences: text()
    .array()
    .notNull()
    .default(sql`'{}'::text[]`),
  createdAt: createdAt(),
  disabledAt: tstz(),
});

export type PublicJwk = {
  kty: "OKP";
  crv: "Ed25519";
  x: string;
  kid: string;
  alg: "EdDSA";
  use: "sig";
};

export const signingKeys = pgTable(
  "signing_keys",
  {
    kid: text().primaryKey(),
    publicJwk: jsonb().$type<PublicJwk>().notNull(),
    status: signingKeyStatus().notNull().default("active"),
    createdAt: createdAt(),
    retiredAt: tstz(),
  },
  (t) => [
    uniqueIndex("signing_keys_single_active_key")
      .on(t.status)
      .where(sql`${t.status} = 'active'`),
  ],
);
