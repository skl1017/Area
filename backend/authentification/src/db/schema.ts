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

// Column names are camelCase here and snake_case in the database
// (casing: "snake_case" in src/lib/drizzle.ts and drizzle.config.ts).
//
// Secrets: the local password is hashed with Argon2id; every other secret
// (refresh token, e-mail token, AREA code, client secret) is random with high
// entropy and stored as its SHA-256 in hex, never in clear.

const tstz = () => timestamp({ withTimezone: true });
const createdAt = () => tstz().notNull().defaultNow();
const id = () => uuid().primaryKey().$defaultFn(uuidv7);

// ── Enums ───────────────────────────────────────────────────────────────

export const locale = pgEnum("locale", ["fr", "en"]);
const OIDC_PROVIDERS = ["google", "microsoft"] as const;
export const oidcProvider = pgEnum("oidc_provider", OIDC_PROVIDERS);
// How an account logs in: "local" is e-mail + password, the others are OIDC.
export const accountProvider = pgEnum("account_provider", [
  "local",
  ...OIDC_PROVIDERS,
]);
export const signingKeyStatus = pgEnum("signing_key_status", [
  "active",
  "retiring",
  "retired",
]);

// ── User to machine ─────────────────────────────────────────────────────

// A person. id is the JWT `sub`. How they log in lives in accounts.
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

// One way for a user to log in, at most one per provider:
// - "local": passwordHash (Argon2id) set, providerAccountId and email null;
// - OIDC ("google", …): providerAccountId (the provider's `sub`) and email
//   (as given by the provider) set, passwordHash null.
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

// Opaque refresh tokens, rotated on every use. replacedBy points to the token
// issued by the rotation: presenting a token that was already replaced is a
// reuse, and revokes its whole family.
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

// Single-use e-mail confirmation tokens, valid 24 h.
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

// Pending OIDC login, from /oidc/{provider}/start to /callback. state, nonce
// and codeVerifier belong to auth-service's own flow with the provider; the
// client* columns are what the client sent, checked again on /oidc/token.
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

// Single-use AREA code returned to the client after an OIDC login, valid
// 60 s, exchanged on /oidc/token with the client's PKCE verifier.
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

// ── Machine to machine ──────────────────────────────────────────────────

// Internal services authenticated with client_credentials on /oauth/token.
// A token gets `sub = svc:<clientId>`, an `aud` taken from allowedAudiences
// (the target service) and a `scope` within allowedScopes.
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

// ── Signing keys ────────────────────────────────────────────────────────

export type PublicJwk = {
  kty: "OKP";
  crv: "Ed25519";
  x: string;
  kid: string;
  alg: "EdDSA";
  use: "sig";
};

// Public half of the Ed25519 keys published on /.well-known/jwks.json.
// Private keys are Docker secrets and never stored here. At most one key is
// active; retiring keys stay in the JWKS until every token they signed expired.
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
