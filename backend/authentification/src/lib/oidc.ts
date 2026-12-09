import * as client from "openid-client";
import {
  GOOGLE,
  PUBLIC_BASE_PATH,
  PUBLIC_ORIGIN,
  type OidcClientConfig,
} from "./env.js";

// Relying party side of the OIDC login: auth-service against the identity
// provider (Google). The client <-> auth-service half of the flow lives in
// the routes.

export const OIDC_SCOPE = "openid email profile";

export type OidcProviderName = "google";

// What auth-service keeps of the provider's ID token.
export type OidcIdentity = {
  subject: string;
  email: string;
  emailVerified: boolean;
};

export type OidcProvider = {
  readonly callbackUrl: string;
  authorizationUrl(request: {
    state: string;
    nonce: string;
    codeVerifier: string;
  }): Promise<URL>;
  exchange(request: {
    callbackParams: URLSearchParams;
    state: string;
    nonce: string;
    codeVerifier: string;
  }): Promise<OidcIdentity>;
};

function createProvider(
  name: OidcProviderName,
  config: OidcClientConfig,
): OidcProvider {
  const callbackUrl = `${PUBLIC_ORIGIN}${PUBLIC_BASE_PATH}/oidc/${name}/callback`;

  let discovered: Promise<client.Configuration> | undefined;
  const configuration = (): Promise<client.Configuration> => {
    discovered ??= client
      .discovery(
        new URL(config.issuer),
        config.clientId,
        undefined,
        client.ClientSecretPost(config.clientSecret),
      )
      .catch((err: unknown) => {
        discovered = undefined;
        throw err;
      });
    return discovered;
  };

  return {
    callbackUrl,

    async authorizationUrl({ state, nonce, codeVerifier }) {
      return client.buildAuthorizationUrl(await configuration(), {
        redirect_uri: callbackUrl,
        response_type: "code",
        scope: OIDC_SCOPE,
        state,
        nonce,
        code_challenge: await client.calculatePKCECodeChallenge(codeVerifier),
        code_challenge_method: "S256",
      });
    },

    async exchange({ callbackParams, state, nonce, codeVerifier }) {
      // The redirect_uri of the token request is this URL without its query.
      const currentUrl = new URL(callbackUrl);
      currentUrl.search = callbackParams.toString();
      const tokens = await client.authorizationCodeGrant(
        await configuration(),
        currentUrl,
        {
          pkceCodeVerifier: codeVerifier,
          expectedState: state,
          expectedNonce: nonce,
          idTokenExpected: true,
        },
      );
      const claims = tokens.claims();
      if (!claims) throw new Error("no ID token in the token response");
      if (typeof claims.email !== "string" || claims.email === "") {
        throw new Error("no e-mail in the ID token");
      }
      return {
        subject: claims.sub,
        email: claims.email,
        emailVerified: claims.email_verified === true,
      };
    },
  };
}

const providers: Partial<Record<OidcProviderName, OidcProvider>> = {};
if (GOOGLE) providers.google = createProvider("google", GOOGLE);

// null when the provider is not configured.
export function oidcProvider(name: OidcProviderName): OidcProvider | null {
  return providers[name] ?? null;
}
