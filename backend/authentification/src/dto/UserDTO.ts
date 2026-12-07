import type { AccountRow, UserRow } from "../lib/accounts.js";
import type { Locale } from "../lib/mailer.js";

export type UserDTO = {
  id: string;
  email: string;
  emailVerified: boolean;
  locale: Locale;
  identities: { provider: string; email: string; linkedAt: string }[];
  createdAt: string;
};

export function toUserDTO(user: UserRow, userAccounts: AccountRow[]): UserDTO {
  return {
    id: user.id,
    email: user.email,
    emailVerified: user.emailVerifiedAt !== null,
    locale: user.locale,
    identities: userAccounts
      .filter((a) => a.provider !== "local")
      .map((a) => ({
        provider: a.provider,
        email: a.email ?? "",
        linkedAt: a.createdAt.toISOString(),
      })),
    createdAt: user.createdAt.toISOString(),
  };
}
