import type { AccessTokenClaims } from "./lib/access-token.js";

// Context variables of the routers and middleware (`c.var`).
export type AppEnv = {
  Variables: {
    // Set by requireUser: the verified access token.
    user: AccessTokenClaims;
  };
};
