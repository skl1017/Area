import { createHash, randomBytes } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { vi } from "vitest";

// In-process OIDC provider standing in for Google or Microsoft: it answers
// the fetch calls of openid-client (discovery, JWKS, token endpoint) and
// plays the user's login on the authorization endpoint. Client ids and
// secrets are the *_CLIENT_* values of vitest.config.ts.

export type FakeProviderOptions = {
  // Where discovery is fetched, the issuer configured in env.ts.
  issuer: string;
  // Issuer announced by discovery when it differs (Entra multi-tenant).
  metadataIssuer?: string;
  clientId: string;
  clientSecret: string;
};

export const FAKE_GOOGLE: FakeProviderOptions = {
  issuer: "https://accounts.google.com",
  clientId: "test-client",
  clientSecret: "test-secret",
};

export const FAKE_MICROSOFT: FakeProviderOptions = {
  issuer: "https://login.microsoftonline.com/common/v2.0",
  metadataIssuer: "https://login.microsoftonline.com/{tenantid}/v2.0",
  clientId: "test-ms-client",
  clientSecret: "test-ms-secret",
};

export const FAKE_ISSUER = FAKE_GOOGLE.issuer;
export const FAKE_CLIENT_ID = FAKE_GOOGLE.clientId;

export type FakeUser = {
  sub: string;
  email?: string;
  email_verified?: boolean;
  // Other claims of the ID token, e.g. Microsoft's tid and xms_edov.
  claims?: Record<string, unknown>;
};

// Deviations applied to the next ID tokens, to test the checks.
export type IdTokenOverrides = {
  iss?: string;
  aud?: string;
  nonce?: string;
};

type PendingCode = {
  user: FakeUser;
  nonce: string;
  codeChallenge: string;
  redirectUri: string;
  used: boolean;
};

const KID = "fake-key";

export class FakeOidcProvider {
  overrides: IdTokenOverrides = {};
  failDiscovery = false;
  discoveryCalls = 0;
  private codes = new Map<string, PendingCode>();

  private constructor(
    private readonly options: FakeProviderOptions,
    private readonly key: CryptoKey,
    private readonly publicJwk: Record<string, unknown>,
  ) {}

  static async create(
    options: FakeProviderOptions = FAKE_GOOGLE,
  ): Promise<FakeOidcProvider> {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = {
      ...(await exportJWK(publicKey)),
      kid: KID,
      alg: "RS256",
      use: "sig",
    };
    return new FakeOidcProvider(options, privateKey, jwk);
  }

  // Routes openid-client's requests to this provider until unstubAllGlobals.
  install(): void {
    vi.stubGlobal("fetch", (input: RequestInfo | URL, init?: RequestInit) =>
      this.handle(new Request(input, init)),
    );
  }

  // The user logs in on the authorization page: returns the query string the
  // provider would send to the callback.
  login(authorizationUrl: URL, user: FakeUser): URLSearchParams {
    const p = authorizationUrl.searchParams;
    const code = randomBytes(16).toString("base64url");
    this.codes.set(code, {
      user,
      nonce: p.get("nonce") ?? "",
      codeChallenge: p.get("code_challenge") ?? "",
      redirectUri: p.get("redirect_uri") ?? "",
      used: false,
    });
    return new URLSearchParams({ code, state: p.get("state") ?? "" });
  }

  private async handle(req: Request): Promise<Response> {
    const url = new URL(req.url);
    const { issuer, metadataIssuer } = this.options;
    const base = new URL(issuer);
    if (url.origin !== base.origin) {
      throw new Error(`unexpected request to ${req.url}`);
    }
    switch (url.pathname.slice(base.pathname.replace(/\/$/, "").length)) {
      case "/.well-known/openid-configuration":
        this.discoveryCalls += 1;
        if (this.failDiscovery) return new Response("down", { status: 503 });
        return Response.json({
          issuer: metadataIssuer ?? issuer,
          authorization_endpoint: `${issuer}/authorize`,
          token_endpoint: `${issuer}/token`,
          jwks_uri: `${issuer}/jwks`,
          response_types_supported: ["code"],
          subject_types_supported: ["public"],
          id_token_signing_alg_values_supported: ["RS256"],
          code_challenge_methods_supported: ["S256"],
          token_endpoint_auth_methods_supported: ["client_secret_post"],
        });
      case "/jwks":
        return Response.json({ keys: [this.publicJwk] });
      case "/token":
        return this.token(new URLSearchParams(await req.text()));
      default:
        return new Response("not found", { status: 404 });
    }
  }

  private async token(form: URLSearchParams): Promise<Response> {
    const invalid = (error: string) =>
      Response.json({ error }, { status: 400 });
    if (
      form.get("client_id") !== this.options.clientId ||
      form.get("client_secret") !== this.options.clientSecret
    ) {
      return Response.json({ error: "invalid_client" }, { status: 401 });
    }
    if (form.get("grant_type") !== "authorization_code") {
      return invalid("unsupported_grant_type");
    }
    const pending = this.codes.get(form.get("code") ?? "");
    if (!pending || pending.used) return invalid("invalid_grant");
    pending.used = true;
    if (form.get("redirect_uri") !== pending.redirectUri) {
      return invalid("invalid_grant");
    }
    const challenge = createHash("sha256")
      .update(form.get("code_verifier") ?? "")
      .digest("base64url");
    if (challenge !== pending.codeChallenge) return invalid("invalid_grant");

    const o = this.overrides;
    const { user } = pending;
    const { issuer, metadataIssuer, clientId } = this.options;
    // Entra: the issuer of the user's own tenant.
    const tokenIssuer = metadataIssuer
      ? metadataIssuer.replace("{tenantid}", String(user.claims?.["tid"]))
      : issuer;
    const idToken = await new SignJWT({
      ...user.claims,
      nonce: o.nonce ?? pending.nonce,
      ...(pending.user.email !== undefined && { email: pending.user.email }),
      ...(pending.user.email_verified !== undefined && {
        email_verified: pending.user.email_verified,
      }),
    })
      .setProtectedHeader({ alg: "RS256", kid: KID })
      .setIssuer(o.iss ?? tokenIssuer)
      .setAudience(o.aud ?? clientId)
      .setSubject(pending.user.sub)
      .setIssuedAt()
      .setExpirationTime("5m")
      .sign(this.key);
    return Response.json({
      access_token: randomBytes(16).toString("base64url"),
      token_type: "Bearer",
      expires_in: 3600,
      id_token: idToken,
    });
  }
}
