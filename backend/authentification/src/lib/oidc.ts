import * as client from "openid-client";
import {
  GOOGLE,
  MICROSOFT,
  PUBLIC_BASE_PATH,
  PUBLIC_ORIGIN,
  type OidcClientConfig,
} from "./env.js";

export const OIDC_SCOPE = "openid email profile";

export type OidcProviderName = "google" | "microsoft";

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

// The provider's discovery document could not be fetched (network, outage).
export class OidcProviderUnavailableError extends Error {
  constructor(provider: OidcProviderName, cause: unknown) {
    super(`OIDC provider ${provider} unavailable`, { cause });
  }
}

type IdTokenClaims = NonNullable<
  ReturnType<client.TokenEndpointResponseHelpers["claims"]>
>;

// Whether the provider vouches for the e-mail of the ID token, the basis of
// the account linking.
type EmailVerified = (claims: IdTokenClaims) => boolean;

const googleEmailVerified: EmailVerified = (claims) =>
  claims.email_verified === true;

// Tenant of personal Microsoft accounts, whose e-mail Microsoft verified.
const MICROSOFT_CONSUMERS_TENANT = "9188040d-6c67-4c5b-b112-36a304b66dad";

// Microsoft sends no email_verified, and the admin of a work or school tenant
// can set any e-mail ("nOAuth"). Trusted only for personal accounts, or when
// xms_edov says the tenant owns the e-mail domain.
const microsoftEmailVerified: EmailVerified = (claims) =>
  claims.tid === MICROSOFT_CONSUMERS_TENANT || claims.xms_edov === true;

function createProvider(
  name: OidcProviderName,
  config: OidcClientConfig,
  emailVerified: EmailVerified,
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
        throw new OidcProviderUnavailableError(name, err);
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
        emailVerified: emailVerified(claims),
      };
    },
  };
}

const providers: Partial<Record<OidcProviderName, OidcProvider>> = {};
if (GOOGLE) {
  providers.google = createProvider("google", GOOGLE, googleEmailVerified);
}
// openid-client checks the `iss` of a Microsoft ID token against the issuer
// template of the multi-tenant endpoint and the token's `tid`.
if (MICROSOFT) {
  providers.microsoft = createProvider(
    "microsoft",
    MICROSOFT,
    microsoftEmailVerified,
  );
}

export function oidcProvider(name: OidcProviderName): OidcProvider | null {
  return providers[name] ?? null;
}
