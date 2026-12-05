import { relations } from "drizzle-orm";
import {
  accounts,
  emailVerificationTokens,
  oidcAuthorizationCodes,
  refreshTokens,
  users,
} from "./schema.js";

export const usersRelations = relations(users, ({ many }) => ({
  accounts: many(accounts),
  refreshTokens: many(refreshTokens),
  emailVerificationTokens: many(emailVerificationTokens),
  oidcAuthorizationCodes: many(oidcAuthorizationCodes),
}));

export const accountsRelations = relations(accounts, ({ one }) => ({
  user: one(users, { fields: [accounts.userId], references: [users.id] }),
}));

export const refreshTokensRelations = relations(refreshTokens, ({ one }) => ({
  user: one(users, { fields: [refreshTokens.userId], references: [users.id] }),
}));

export const emailVerificationTokensRelations = relations(
  emailVerificationTokens,
  ({ one }) => ({
    user: one(users, {
      fields: [emailVerificationTokens.userId],
      references: [users.id],
    }),
  }),
);

export const oidcAuthorizationCodesRelations = relations(
  oidcAuthorizationCodes,
  ({ one }) => ({
    user: one(users, {
      fields: [oidcAuthorizationCodes.userId],
      references: [users.id],
    }),
  }),
);
