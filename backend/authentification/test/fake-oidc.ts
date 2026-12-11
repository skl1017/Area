import { createHash, randomBytes } from "node:crypto";
import { exportJWK, generateKeyPair, SignJWT, type CryptoKey } from "jose";
import { vi } from "vitest";

// In-process OIDC provider standing in for Google: it answers the fetch
// calls of openid-client (discovery, JWKS, token endpoint) and plays the
// user's login on the authorization endpoint. Its issuer, client id and
// secret are the GOOGLE_* values of vitest.config.ts.

export const FAKE_ISSUER = "https://accounts.google.com";
export const FAKE_CLIENT_ID = "test-client";
export const FAKE_CLIENT_SECRET = "test-secret";

export type FakeUser = {
  sub: string;
  email?: string;
  email_verified?: boolean;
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
    private readonly key: CryptoKey,
    private readonly publicJwk: Record<string, unknown>,
  ) {}

  static async create(): Promise<FakeOidcProvider> {
    const { privateKey, publicKey } = await generateKeyPair("RS256");
    const jwk = {
      ...(await exportJWK(publicKey)),
      kid: KID,
      alg: "RS256",
      use: "sig",
    };
    return new FakeOidcProvider(privateKey, jwk);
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
    if (url.origin !== FAKE_ISSUER) {
      throw new Error(`unexpected request to ${req.url}`);
    }
    switch (url.pathname) {
      case "/.well-known/openid-configuration":
        this.discoveryCalls += 1;
        if (this.failDiscovery) return new Response("down", { status: 503 });
        return Response.json({
          issuer: FAKE_ISSUER,
          authorization_endpoint: `${FAKE_ISSUER}/authorize`,
          token_endpoint: `${FAKE_ISSUER}/token`,
          jwks_uri: `${FAKE_ISSUER}/jwks`,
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
      form.get("client_id") !== FAKE_CLIENT_ID ||
      form.get("client_secret") !== FAKE_CLIENT_SECRET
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
    const idToken = await new SignJWT({
      nonce: o.nonce ?? pending.nonce,
      ...(pending.user.email !== undefined && { email: pending.user.email }),
      ...(pending.user.email_verified !== undefined && {
        email_verified: pending.user.email_verified,
      }),
    })
      .setProtectedHeader({ alg: "RS256", kid: KID })
      .setIssuer(o.iss ?? FAKE_ISSUER)
      .setAudience(o.aud ?? FAKE_CLIENT_ID)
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
