# Connector Service: OAuth2 Providers

This guide covers two separate tasks:

1. Registering an OAuth2 provider so an AREA user can connect an account.
2. Adding workflow nodes that read or write data through that provider's API.

OAuth2 connection only obtains and securely stores credentials. It does not
implement provider API calls or add provider actions to the workflow catalog.

## Register a Provider

Choose a stable service ID that matches the catalog entry and the URL path. It
must be lowercase, begin with a letter, contain only lowercase letters, digits,
or underscores, and be at most 64 characters. For example, `github`.

Create an OAuth application in the provider's developer console. Configure its
callback URL as:

```text
http://localhost:8080/api/v1/connections/<service-id>/callback
```

Replace the local URL with the public gateway URL in a deployed environment.
The provider's callback URL must exactly match `OAUTH2_<SERVICE>_REDIRECT_URI`.

Copy `backend/connector/.env.example` to `backend/connector/.env` and add a
variable group for the service. Compose loads this file into the connector
container. For GitHub:

```dotenv
OAUTH2_GITHUB_CLIENT_ID=your-client-id
OAUTH2_GITHUB_CLIENT_SECRET=your-client-secret
OAUTH2_GITHUB_AUTHORIZATION_URL=https://github.com/login/oauth/authorize
OAUTH2_GITHUB_TOKEN_URL=https://github.com/login/oauth/access_token
OAUTH2_GITHUB_REDIRECT_URI=http://localhost:8080/api/v1/connections/github/callback
OAUTH2_GITHUB_SCOPES=repo
OAUTH2_GITHUB_PKCE=true
OAUTH2_GITHUB_CLIENT_AUTH_METHOD=client_secret_post
```

Configuration fields:

| Variable suffix | Meaning |
|---|---|
| `CLIENT_ID` | OAuth application client ID. |
| `CLIENT_SECRET` | Client secret; required unless auth method is `none`. |
| `AUTHORIZATION_URL` | Provider authorization endpoint. |
| `TOKEN_URL` | Provider token and refresh endpoint. |
| `REDIRECT_URI` | Connector callback URL registered with the provider. |
| `SCOPES` | Space-separated provider permissions requested during authorization. |
| `PKCE` | Enables PKCE; defaults to `true`. Set `false` only if the provider cannot use it. |
| `CLIENT_AUTH_METHOD` | `client_secret_post`, `client_secret_basic`, or `none`; defaults to `client_secret_post`. |
| `SCOPE_SEPARATOR` | Separator of `scope` in the authorization URL; defaults to a space. Linear uses `,`. |
| `AUTHORIZATION_PARAMS` | Extra authorization URL parameters, URL-encoded (`access_type=offline&prompt=consent`). Parameters set by the connector (`state`, `scope`, PKCE…) are rejected. |

Use the prefix `OAUTH2_<SERVICE-ID-IN-UPPERCASE>_` for each provider. Do not
commit `backend/connector/.env` or put provider secrets in web or mobile
configuration.

`CONNECTOR_ENCRYPTION_KEY` (base64, 32 bytes) encrypts the stored tokens at rest;
it has nothing to do with TLS, which the infrastructure terminates in front of
the service. The key is a secret owned by the infrastructure: Dokploy injects it
and the deployment fails if it is missing. Local Compose and CI use a public
development-only fallback when the variable is unset. For persisted local data,
export your own key in your shell or the root `.env` (generate it with
`openssl rand -base64 32`). Do not change it while encrypted connections still
need to be read.

### Linear

Create an OAuth2 application in Linear (Settings › API › OAuth applications)
with the callback `<origin>/api/v1/connections/linear/callback`.

```dotenv
OAUTH2_LINEAR_CLIENT_ID=your-client-id
OAUTH2_LINEAR_CLIENT_SECRET=your-client-secret
OAUTH2_LINEAR_AUTHORIZATION_URL=https://linear.app/oauth/authorize
OAUTH2_LINEAR_TOKEN_URL=https://api.linear.app/oauth/token
OAUTH2_LINEAR_REDIRECT_URI=http://localhost:8080/api/v1/connections/linear/callback
OAUTH2_LINEAR_SCOPES=read write
OAUTH2_LINEAR_SCOPE_SEPARATOR=,
OAUTH2_LINEAR_PKCE=true
```

Access tokens last 24 hours. Each refresh returns a new refresh token, which
the connector stores in place of the old one.

### Gmail

Create an OAuth client of type *Web application* in Google Cloud, enable the
Gmail API, and add the callback `<origin>/api/v1/connections/gmail/callback`.
The consent screen stays in **Testing** mode: only the listed test users can
connect, and Google revokes their refresh token after **7 days**. The next
refresh then fails with `invalid_grant`, the connection moves to `paused_auth`,
and the user must connect Gmail again (do it before a demo).

```dotenv
OAUTH2_GMAIL_CLIENT_ID=your-client-id
OAUTH2_GMAIL_CLIENT_SECRET=your-client-secret
OAUTH2_GMAIL_AUTHORIZATION_URL=https://accounts.google.com/o/oauth2/v2/auth
OAUTH2_GMAIL_TOKEN_URL=https://oauth2.googleapis.com/token
OAUTH2_GMAIL_REDIRECT_URI=http://localhost:8080/api/v1/connections/gmail/callback
OAUTH2_GMAIL_SCOPES=https://www.googleapis.com/auth/gmail.readonly https://www.googleapis.com/auth/gmail.send
OAUTH2_GMAIL_AUTHORIZATION_PARAMS=access_type=offline&prompt=consent
OAUTH2_GMAIL_PKCE=true
```

`access_type=offline` makes Google return a refresh token, and
`prompt=consent` makes it return one again when the user reconnects. Google
does not rotate it: the connector keeps the stored one after a refresh.

The account label shown in the connection list is the GitHub login, the Linear
e-mail, or the Gmail address.

## OAuth Connection Flow

The client return URL is different from the provider callback URL. The route
accepts only the client return URLs listed in `CONNECTOR_ALLOWED_CLIENT_REDIRECTS`
(comma separated). The default, for local development, is:

- `http://localhost:8081/connections/callback` (web, Vite dev server)
- `http://localhost/connections/callback` (web, whole stack behind the gateway)
- `area://connections/callback` (mobile)

On Dokploy, `deploy/docker-compose.dokploy.yml` builds the allowlist and the
provider callback URLs from `PUBLIC_URL`, the origin of the environment (for
example `https://area.valty.dev`). Set it in each Dokploy compose.

The flow is:

1. The signed-in client calls `POST /api/v1/connections/<service-id>/authorize`
   with its AREA bearer token and JSON body:

   ```json
   { "redirectUri": "http://localhost:8081/connections/callback" }
   ```

2. The connector validates the bearer token, validates that client return URL,
   creates single-use state bound to the user for ten minutes, and returns
   `{ "authorizationUrl": "..." }`. PKCE is enabled according to provider
   configuration. For an `http(s)` return URL the response also sets an
   `HttpOnly`, `Secure`, `SameSite=Lax` cookie whose hash is stored with the
   state: the callback rejects the state (`INVALID_STATE`) unless the same
   browser sends the cookie, so an authorization link cannot be completed by
   another user (CSRF). Native clients using a custom scheme (`area://`) share
   no cookie jar with the system browser and are not bound this way.
3. The client opens `authorizationUrl`. The provider redirects the browser to
   the connector callback with `code` and `state` (or an OAuth error).
4. The connector validates and consumes the state, exchanges the code, encrypts
   the token set using AES-256-GCM envelope encryption, and stores the
   connection in the connector database.
5. The connector redirects to the client return URL with
   `?status=connected&connectionId=<uuid>`, or `?status=error&error=<reason>`.

The connector API does not return provider access or refresh tokens. Token
refresh is performed by the connector service using the provider's token
endpoint. The connection row is locked during a refresh, so concurrent Workers
never replay the same (possibly rotated) refresh token. If the provider answers
`invalid_grant`, the connection moves to `paused_auth` and the internal route
answers `409 REAUTH_REQUIRED` until the user connects the service again.
Reconnecting keeps the same connection id.

### Local OAuth Testing Without an AREA Token

The normal authorize route requires a valid AREA bearer token. For local
provider-flow testing only, set both variables in the ignored
`backend/connector/.env` file:

```dotenv
APP_ENV=development
CONNECTOR_DEV_AUTH_BYPASS=true
```

Restart the connector after changing the file. The connector uses the fixed
local test user ID `00000000-0000-0000-0000-000000000001` for authorization
state and the resulting connection. The bypass is off by default and startup
fails if it is enabled unless `APP_ENV=development`. Remove the bypass setting
after testing so that route access again requires a valid AREA bearer token.

## Fetch Provider Data

Connecting an account is only the credential step. Provider data retrieval
belongs in workflow nodes executed by Workers, not in frontend code and not in
the connector's public API. Follow the shared `Node<T, U>` / `TriggerNode`
contracts described in [the architecture](../../doc/ARCHITECTURE.md) and keep
each provider operation in the shared node implementation so all Workers use
the same code.

For each provider operation:

1. Decide what data the node reads or writes and which provider API endpoint
   supports it. Check the provider's required scopes, pagination, rate limits,
   and error responses.
2. Add the node's metadata, declared inputs and outputs, and implementation to
   the shared node registry. Keep the node's API client call in the Worker-side
   node implementation; use request timeouts and handle provider pagination
   explicitly.
3. The Worker obtains the user's token from
   `POST /internal/connections/{connectionId}/access-token`, described in
   `doc/api/internal/connector.openapi.yaml`. It must send its auth-service
   client_credentials JWT (`sub=svc:worker`, `aud=connector-service`, scope
   `credentials:read`) and the `userId` in the request body. Connector checks
   ownership, decrypts the token internally, refreshes it when it expires
   within 30 seconds, and returns only `accessToken` and `tokenType`. The route
   is not exposed through the public gateway. Never return credentials to web
   or mobile clients or log them. The Worker should cache the token only until
   its known expiry and request a fresh one when needed.
4. Use the access token only for the provider API request. When the provider
   returns an expired-token response, refresh through connector and retry only
   when the operation is safe to retry. If refresh returns `invalid_grant`,
   mark the connection `paused_auth` so the user can reconnect.
5. For trigger nodes, implement polling or webhook parsing through the
   `TriggerNode` contract. Persist polling cursors/checkpoints through the
   workflow execution design, deduplicate events, and respect provider rate
   limits. Do not make a per-user provider poller in the connector.
6. Add tests for node inputs/outputs, provider response parsing, pagination,
   errors, and refresh behavior. Add the node to the generated catalog; clients
   discover it from the catalog rather than maintaining a provider list.

The public connection list and delete operations are also part of
`doc/api/v0/connector.openapi.yaml`; they are separate from implementing a
provider's data API node.
