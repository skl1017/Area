use std::{sync::Arc, time::Duration};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::{RngCore, rngs::OsRng};
use reqwest::{
    Client,
    header::{ACCEPT, USER_AGENT},
};
use sea_orm::{DatabaseConnection, DatabaseTransaction, TransactionTrait};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use sha2::{Digest, Sha256};
use uuid::Uuid;

use super::{
    config::{ClientAuthMethod, OAuth2ProviderConfig},
    crypto::TokenCipher,
    error::OAuth2Error,
    refresh_locks::RefreshLocks,
};
use crate::db::{ConnectionRepo, ConnectionTokens, NewOAuthState, OAuthStateRepo};

const STATE_TTL: Duration = Duration::from_secs(600);
// Below the 10 s request timeout of the HTTP server, so a slow provider usually
// produces a handled error. A refresh still survives that timeout: it runs in
// its own task (see `usable_tokens`).
const PROVIDER_TIMEOUT: Duration = Duration::from_secs(8);
const ACCOUNT_LABEL_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Clone)]
pub struct OAuth2Service {
    db: DatabaseConnection,
    http: Client,
    cipher: TokenCipher,
    refresh_locks: Arc<RefreshLocks>,
}

#[derive(Debug, Serialize, Deserialize)]
pub struct TokenSet {
    pub access_token: String,
    pub refresh_token: Option<String>,
    pub token_type: String,
    pub expires_in: Option<i64>,
    pub scopes: Vec<String>,
}

#[derive(Debug)]
pub struct CallbackResult {
    pub connection_id: Uuid,
    pub client_redirect_uri: String,
}

#[derive(Deserialize)]
struct TokenResponse {
    access_token: String,
    token_type: String,
    refresh_token: Option<String>,
    expires_in: Option<i64>,
    scope: Option<ScopeField>,
}

/// `scope` is a space separated string per RFC 6749, a comma separated string
/// for GitHub, and may be an array for some providers.
#[derive(Deserialize)]
#[serde(untagged)]
enum ScopeField {
    Text(String),
    List(Vec<String>),
}

impl ScopeField {
    fn into_scopes(self) -> Vec<String> {
        match self {
            Self::Text(value) => parse_scopes(&value),
            Self::List(values) => values
                .iter()
                .flat_map(|value| parse_scopes(value))
                .collect(),
        }
    }
}

#[derive(Debug)]
pub struct AuthorizationStart {
    pub url: String,
    /// Set when the flow runs in a browser: it must be sent back as a cookie.
    pub browser_nonce: Option<String>,
}

struct PendingAuthorization {
    user_id: Uuid,
    client_redirect_uri: String,
    verifier: Option<String>,
}

struct StoredConnection {
    service_id: String,
    scopes: Vec<String>,
    needs_refresh: bool,
    tokens: TokenSet,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AccessToken {
    pub access_token: String,
    pub token_type: String,
}

impl OAuth2Service {
    pub fn from_env(db: DatabaseConnection) -> Result<Self, OAuth2Error> {
        let http = Client::builder()
            .timeout(PROVIDER_TIMEOUT)
            .build()
            .map_err(|_| OAuth2Error::InvalidConfiguration("HTTP client".into()))?;
        Ok(Self {
            db,
            http,
            cipher: TokenCipher::from_env()?,
            refresh_locks: Arc::default(),
        })
    }

    fn states(&self) -> OAuthStateRepo<'_> {
        OAuthStateRepo::new(&self.db)
    }

    fn connections(&self) -> ConnectionRepo<'_> {
        ConnectionRepo::new(&self.db)
    }

    pub async fn authorization_url(
        &self,
        user_id: Uuid,
        provider: &OAuth2ProviderConfig,
        client_redirect_uri: &str,
        bind_browser: bool,
    ) -> Result<AuthorizationStart, OAuth2Error> {
        let (state, verifier, browser_nonce) = self
            .create_authorization_state(user_id, provider, client_redirect_uri, bind_browser)
            .await?;
        Ok(AuthorizationStart {
            url: build_authorization_url(provider, &state, verifier.as_deref()),
            browser_nonce,
        })
    }

    async fn create_authorization_state(
        &self,
        user_id: Uuid,
        provider: &OAuth2ProviderConfig,
        client_redirect_uri: &str,
        bind_browser: bool,
    ) -> Result<(String, Option<String>, Option<String>), OAuth2Error> {
        let mut state_bytes = [0_u8; 32];
        OsRng.fill_bytes(&mut state_bytes);
        let state = URL_SAFE_NO_PAD.encode(state_bytes);
        let state_hash = Sha256::digest(state.as_bytes()).to_vec();
        let browser_nonce = bind_browser.then(|| {
            let mut nonce_bytes = [0_u8; 32];
            OsRng.fill_bytes(&mut nonce_bytes);
            URL_SAFE_NO_PAD.encode(nonce_bytes)
        });
        let nonce_hash = browser_nonce
            .as_deref()
            .map(|nonce| Sha256::digest(nonce.as_bytes()).to_vec());
        let verifier = if provider.pkce_enabled {
            let mut verifier_bytes = [0_u8; 32];
            OsRng.fill_bytes(&mut verifier_bytes);
            Some(URL_SAFE_NO_PAD.encode(verifier_bytes))
        } else {
            None
        };
        let encrypted_verifier = verifier
            .as_deref()
            .map(|value| self.cipher.seal(value.as_bytes(), &state_hash))
            .transpose()?;

        self.states().delete_expired().await?;
        self.states()
            .create(NewOAuthState {
                state_hash: &state_hash,
                user_id,
                service_id: &provider.service_id,
                client_redirect_uri,
                verifier: encrypted_verifier.as_ref(),
                browser_nonce_hash: nonce_hash.as_deref(),
                ttl_secs: STATE_TTL.as_secs() as i64,
            })
            .await?;
        Ok((state, verifier, browser_nonce))
    }

    pub async fn pending_redirect_uri(
        &self,
        service_id: &str,
        state: &str,
    ) -> Result<String, OAuth2Error> {
        let state_hash = Sha256::digest(state.as_bytes()).to_vec();
        self.states()
            .find_redirect_uri(service_id, &state_hash)
            .await?
            .ok_or(OAuth2Error::InvalidState)
    }

    pub async fn consume_state(
        &self,
        service_id: &str,
        state: &str,
    ) -> Result<String, OAuth2Error> {
        let state_hash = Sha256::digest(state.as_bytes()).to_vec();
        self.states()
            .take_redirect_uri(service_id, &state_hash)
            .await?
            .ok_or(OAuth2Error::InvalidState)
    }

    pub async fn exchange_code(
        &self,
        provider: &OAuth2ProviderConfig,
        state: &str,
        code: &str,
        browser_nonce: Option<&str>,
    ) -> Result<CallbackResult, OAuth2Error> {
        if code.is_empty() {
            return Err(OAuth2Error::MissingCode);
        }
        let pending = self
            .take_authorization_state(provider, state, browser_nonce)
            .await?;
        let mut form = vec![
            ("grant_type", "authorization_code".to_owned()),
            ("code", code.to_owned()),
            ("redirect_uri", provider.redirect_uri.to_string()),
        ];
        if let Some(verifier) = pending.verifier {
            form.push(("code_verifier", verifier));
        }
        let response = self.request_token(provider, form).await?;
        let scopes = response
            .scope
            .map(ScopeField::into_scopes)
            .filter(|values| !values.is_empty())
            .unwrap_or_else(|| provider.scopes.clone());
        let token_set = TokenSet {
            access_token: response.access_token,
            refresh_token: response.refresh_token,
            token_type: response.token_type,
            expires_in: response.expires_in,
            scopes,
        };
        let connection_id = self
            .store_connection(pending.user_id, &provider.service_id, &token_set)
            .await?;
        Ok(CallbackResult {
            connection_id,
            client_redirect_uri: pending.client_redirect_uri,
        })
    }

    async fn take_authorization_state(
        &self,
        provider: &OAuth2ProviderConfig,
        state: &str,
        browser_nonce: Option<&str>,
    ) -> Result<PendingAuthorization, OAuth2Error> {
        let state_hash = Sha256::digest(state.as_bytes()).to_vec();
        let taken = self
            .states()
            .take(&state_hash)
            .await?
            .ok_or(OAuth2Error::InvalidState)?;
        if let Some(expected) = &taken.browser_nonce_hash {
            let provided = browser_nonce
                .map(|nonce| Sha256::digest(nonce.as_bytes()).to_vec())
                .ok_or(OAuth2Error::InvalidState)?;
            if !constant_time_eq(expected, &provided) {
                return Err(OAuth2Error::InvalidState);
            }
        }
        if taken.service_id != provider.service_id {
            return Err(OAuth2Error::ProviderMismatch);
        }
        let verifier = taken
            .verifier
            .map(|encrypted| {
                String::from_utf8(self.cipher.unseal(&encrypted, &state_hash)?)
                    .map_err(|_| OAuth2Error::InvalidStoredData)
            })
            .transpose()?;
        Ok(PendingAuthorization {
            user_id: taken.user_id,
            client_redirect_uri: taken.client_redirect_uri,
            verifier,
        })
    }

    async fn store_connection(
        &self,
        user_id: Uuid,
        service_id: &str,
        token_set: &TokenSet,
    ) -> Result<Uuid, OAuth2Error> {
        let encrypted = self.cipher.seal(
            &serde_json::to_vec(&token_set).map_err(|_| OAuth2Error::InvalidProviderResponse)?,
            &token_aad(user_id, service_id),
        )?;
        let account_label = self
            .resolve_account_label(service_id, &token_set.access_token)
            .await
            .unwrap_or_default();
        // Reconnecting a service keeps the connection id, so workflows that
        // reference it keep working.
        let connection_id = self
            .connections()
            .upsert(
                user_id,
                service_id,
                &encrypted,
                &token_set.scopes,
                token_set.expires_in,
                &account_label,
            )
            .await?;
        Ok(connection_id)
    }

    async fn resolve_account_label(&self, service_id: &str, access_token: &str) -> Option<String> {
        let (request, pointer) = match service_id {
            "github" => (
                self.http
                    .get("https://api.github.com/user")
                    .header(ACCEPT, "application/vnd.github+json"),
                "/login",
            ),
            "linear" => (
                self.http
                    .post("https://api.linear.app/graphql")
                    .json(&json!({ "query": "{ viewer { email } }" })),
                "/data/viewer/email",
            ),
            "gmail" => (
                self.http
                    .get("https://gmail.googleapis.com/gmail/v1/users/me/profile"),
                "/emailAddress",
            ),
            _ => return None,
        };
        let response = request
            .timeout(ACCOUNT_LABEL_TIMEOUT)
            .bearer_auth(access_token)
            .header(USER_AGENT, "AREA-connector")
            .send()
            .await
            .ok()?;
        if !response.status().is_success() {
            return None;
        }
        response
            .json::<Value>()
            .await
            .ok()?
            .pointer(pointer)?
            .as_str()
            .filter(|label| !label.is_empty())
            .map(str::to_owned)
    }

    pub async fn refresh_access_token(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
        provider: &OAuth2ProviderConfig,
    ) -> Result<(), OAuth2Error> {
        self.usable_tokens(user_id, connection_id, provider, true)
            .await
            .map(|_| ())
    }

    pub async fn access_token_for_worker(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
    ) -> Result<AccessToken, OAuth2Error> {
        let service_id = self
            .connections()
            .find_service_id(connection_id, user_id)
            .await?
            .ok_or(OAuth2Error::ConnectionNotFound)?;
        let provider = OAuth2ProviderConfig::from_env(&service_id)?;
        let tokens = self
            .usable_tokens(user_id, connection_id, &provider, false)
            .await?;
        Ok(AccessToken {
            access_token: tokens.access_token,
            token_type: tokens.token_type,
        })
    }

    /// Returns usable tokens, refreshing them when needed. Tokens that are still
    /// valid are read without any lock.
    ///
    /// A refresh runs in its own task, awaited here: if the request is
    /// cancelled (server timeout, client gone), the task still stores what the
    /// provider returned. Otherwise a rotated refresh token could be lost
    /// between the provider's answer and the commit.
    async fn usable_tokens(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
        provider: &OAuth2ProviderConfig,
        force_refresh: bool,
    ) -> Result<TokenSet, OAuth2Error> {
        if !force_refresh {
            let row = self
                .connections()
                .find_tokens(connection_id, user_id)
                .await?
                .ok_or(OAuth2Error::ConnectionNotFound)?;
            let stored = self.decode_connection_tokens(row, user_id, provider)?;
            if !stored.needs_refresh {
                return Ok(stored.tokens);
            }
        }
        let service = self.clone();
        let provider = provider.clone();
        tokio::spawn(async move {
            service
                .refresh_under_lock(user_id, connection_id, &provider, force_refresh)
                .await
        })
        .await
        .map_err(|_| OAuth2Error::RefreshTask)?
    }

    /// Refreshes the tokens of a connection. Callers in this process take turns
    /// on an in-memory lock, so only one of them holds a database connection;
    /// the row lock then covers other replicas. A caller that waited sees the
    /// freshly stored tokens instead of replaying a (possibly rotated) refresh
    /// token. A revoked grant moves the connection to `paused_auth`.
    async fn refresh_under_lock(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
        provider: &OAuth2ProviderConfig,
        force_refresh: bool,
    ) -> Result<TokenSet, OAuth2Error> {
        let _turn = self.refresh_locks.lock(connection_id).await;
        let tx = self.db.begin().await?;
        let row = ConnectionRepo::new(&tx)
            .lock_tokens(connection_id, user_id)
            .await?
            .ok_or(OAuth2Error::ConnectionNotFound)?;
        let stored = self.decode_connection_tokens(row, user_id, provider)?;
        if !force_refresh && !stored.needs_refresh {
            return Ok(stored.tokens);
        }
        match self.refresh_token_set(provider, &stored).await {
            Ok(refreshed) => {
                self.store_refreshed_tokens(
                    &tx,
                    user_id,
                    connection_id,
                    &stored.service_id,
                    &refreshed,
                )
                .await?;
                tx.commit().await?;
                Ok(refreshed)
            }
            Err(OAuth2Error::ReauthRequired) => {
                ConnectionRepo::new(&tx)
                    .pause_auth(connection_id, user_id)
                    .await?;
                tx.commit().await?;
                Err(OAuth2Error::ReauthRequired)
            }
            Err(error) => Err(error),
        }
    }

    fn decode_connection_tokens(
        &self,
        row: ConnectionTokens,
        user_id: Uuid,
        provider: &OAuth2ProviderConfig,
    ) -> Result<StoredConnection, OAuth2Error> {
        if row.service_id != provider.service_id {
            return Err(OAuth2Error::ProviderMismatch);
        }
        if row.status != "active" {
            return Err(OAuth2Error::ReauthRequired);
        }
        let tokens: TokenSet = serde_json::from_slice(
            &self
                .cipher
                .unseal(&row.tokens, &token_aad(user_id, &row.service_id))?,
        )
        .map_err(|_| OAuth2Error::InvalidStoredData)?;
        Ok(StoredConnection {
            service_id: row.service_id,
            scopes: row.scopes,
            needs_refresh: row.needs_refresh,
            tokens,
        })
    }

    async fn refresh_token_set(
        &self,
        provider: &OAuth2ProviderConfig,
        stored: &StoredConnection,
    ) -> Result<TokenSet, OAuth2Error> {
        let refresh_token = stored
            .tokens
            .refresh_token
            .as_deref()
            .ok_or(OAuth2Error::MissingRefreshToken)?;
        let response = self
            .request_token(
                provider,
                vec![
                    ("grant_type", "refresh_token".to_owned()),
                    ("refresh_token", refresh_token.to_owned()),
                ],
            )
            .await?;
        let refreshed_scopes = response
            .scope
            .map(ScopeField::into_scopes)
            .filter(|values| !values.is_empty())
            .unwrap_or_else(|| stored.scopes.clone());
        Ok(TokenSet {
            access_token: response.access_token,
            refresh_token: response
                .refresh_token
                .or(stored.tokens.refresh_token.clone()),
            token_type: response.token_type,
            expires_in: response.expires_in,
            scopes: refreshed_scopes,
        })
    }

    async fn store_refreshed_tokens(
        &self,
        txn: &DatabaseTransaction,
        user_id: Uuid,
        connection_id: Uuid,
        service_id: &str,
        token_set: &TokenSet,
    ) -> Result<(), OAuth2Error> {
        let encrypted = self.cipher.seal(
            &serde_json::to_vec(&token_set).map_err(|_| OAuth2Error::InvalidProviderResponse)?,
            &token_aad(user_id, service_id),
        )?;
        ConnectionRepo::new(txn)
            .update_tokens(
                connection_id,
                user_id,
                &encrypted,
                &token_set.scopes,
                token_set.expires_in,
            )
            .await?;
        Ok(())
    }

    async fn request_token(
        &self,
        provider: &OAuth2ProviderConfig,
        mut form: Vec<(&str, String)>,
    ) -> Result<TokenResponse, OAuth2Error> {
        let mut request = self
            .http
            .post(provider.token_url.clone())
            .header(ACCEPT, "application/json");
        match provider.client_auth_method {
            ClientAuthMethod::ClientSecretPost => {
                form.push(("client_id", provider.client_id.clone()));
                form.push((
                    "client_secret",
                    provider
                        .client_secret
                        .clone()
                        .ok_or_else(|| OAuth2Error::InvalidConfiguration("client secret".into()))?,
                ));
            }
            ClientAuthMethod::ClientSecretBasic => {
                request =
                    request.basic_auth(&provider.client_id, provider.client_secret.as_deref());
            }
            ClientAuthMethod::None => {
                form.push(("client_id", provider.client_id.clone()));
            }
        }
        let response = request
            .form(&form)
            .send()
            .await
            .map_err(|_| OAuth2Error::ProviderRequest)?;
        let success = response.status().is_success();
        // Some providers (GitHub) report errors with a 200 status, so the body
        // is inspected in both cases.
        let body: Value = response.json().await.map_err(|_| {
            if success {
                OAuth2Error::InvalidProviderResponse
            } else {
                OAuth2Error::ProviderRequest
            }
        })?;
        if matches!(
            body.get("error").and_then(Value::as_str),
            Some("invalid_grant" | "bad_refresh_token")
        ) {
            return Err(OAuth2Error::ReauthRequired);
        }
        if !success {
            return Err(OAuth2Error::ProviderRequest);
        }
        let response: TokenResponse =
            serde_json::from_value(body).map_err(|_| OAuth2Error::InvalidProviderResponse)?;
        if response.access_token.is_empty() || response.token_type.is_empty() {
            return Err(OAuth2Error::InvalidProviderResponse);
        }
        Ok(response)
    }
}

fn build_authorization_url(
    provider: &OAuth2ProviderConfig,
    state: &str,
    verifier: Option<&str>,
) -> String {
    let mut url = provider.authorization_url.clone();
    {
        let mut query = url.query_pairs_mut();
        query.append_pair("response_type", "code");
        query.append_pair("client_id", &provider.client_id);
        query.append_pair("redirect_uri", provider.redirect_uri.as_str());
        query.append_pair("state", state);
        if !provider.scopes.is_empty() {
            query.append_pair("scope", &provider.scopes.join(&provider.scope_separator));
        }
        for (key, value) in &provider.authorization_params {
            query.append_pair(key, value);
        }
        if let Some(verifier) = verifier {
            query.append_pair(
                "code_challenge",
                &URL_SAFE_NO_PAD.encode(Sha256::digest(verifier)),
            );
            query.append_pair("code_challenge_method", "S256");
        }
    }
    url.to_string()
}

fn parse_scopes(value: &str) -> Vec<String> {
    value
        .split(|c: char| c == ',' || c.is_whitespace())
        .filter(|scope| !scope.is_empty())
        .map(str::to_owned)
        .collect()
}

fn constant_time_eq(left: &[u8], right: &[u8]) -> bool {
    left.len() == right.len()
        && left
            .iter()
            .zip(right)
            .fold(0_u8, |acc, (a, b)| acc | (a ^ b))
            == 0
}

fn token_aad(user_id: Uuid, service_id: &str) -> Vec<u8> {
    format!("{user_id}:{service_id}").into_bytes()
}

#[cfg(test)]
mod tests {
    use std::{collections::HashMap, sync::Arc};

    use axum::{Form, Json, Router, http::StatusCode, routing::post};
    use reqwest::Client;
    use sea_orm::DatabaseConnection;
    use serde_json::{Value, json};
    use url::Url;

    use super::{
        ClientAuthMethod, OAuth2Error, OAuth2ProviderConfig, OAuth2Service, ScopeField,
        StoredConnection, TokenCipher, TokenSet, build_authorization_url, constant_time_eq,
        parse_scopes,
    };

    fn provider(token_url: &str) -> OAuth2ProviderConfig {
        OAuth2ProviderConfig {
            service_id: "linear".into(),
            client_id: "client".into(),
            client_secret: Some("secret".into()),
            authorization_url: Url::parse("https://linear.app/oauth/authorize").unwrap(),
            token_url: Url::parse(token_url).unwrap(),
            redirect_uri: Url::parse("http://localhost/callback").unwrap(),
            scopes: vec!["read".into(), "write".into()],
            scope_separator: ",".into(),
            authorization_params: vec![("prompt".into(), "consent".into())],
            pkce_enabled: true,
            client_auth_method: ClientAuthMethod::ClientSecretPost,
        }
    }

    fn stored() -> StoredConnection {
        StoredConnection {
            service_id: "linear".into(),
            scopes: vec!["read".into()],
            needs_refresh: true,
            tokens: TokenSet {
                access_token: "old-access".into(),
                refresh_token: Some("old-refresh".into()),
                token_type: "Bearer".into(),
                expires_in: Some(0),
                scopes: vec!["read".into()],
            },
        }
    }

    async fn refresh_with(status: StatusCode, body: Value) -> Result<TokenSet, OAuth2Error> {
        let app = Router::new().route(
            "/token",
            post(
                move |Form(form): Form<HashMap<String, String>>| async move {
                    assert_eq!(form["grant_type"], "refresh_token");
                    assert_eq!(form["refresh_token"], "old-refresh");
                    assert_eq!(form["client_id"], "client");
                    (status, Json(body))
                },
            ),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await });
        let service = OAuth2Service {
            db: DatabaseConnection::Disconnected,
            http: Client::new(),
            cipher: TokenCipher::new([0; 32]),
            refresh_locks: Arc::default(),
        };
        service
            .refresh_token_set(&provider(&format!("http://{address}/token")), &stored())
            .await
    }

    #[test]
    fn authorization_url_uses_separator_params_and_pkce() {
        let url = Url::parse(&build_authorization_url(
            &provider("https://api.linear.app/oauth/token"),
            "state",
            Some("verifier"),
        ))
        .unwrap();
        let query: HashMap<_, _> = url.query_pairs().into_owned().collect();
        assert_eq!(query["scope"], "read,write");
        assert_eq!(query["prompt"], "consent");
        assert_eq!(query["code_challenge_method"], "S256");
        assert_eq!(query["state"], "state");
    }

    #[tokio::test]
    async fn refresh_stores_rotated_refresh_token() {
        let tokens = refresh_with(
            StatusCode::OK,
            json!({"access_token": "new-access", "token_type": "Bearer", "expires_in": 86399, "scope": "read write", "refresh_token": "new-refresh"}),
        )
        .await
        .unwrap();
        assert_eq!(tokens.access_token, "new-access");
        assert_eq!(tokens.refresh_token.as_deref(), Some("new-refresh"));
        assert_eq!(tokens.scopes, ["read", "write"]);
    }

    #[tokio::test]
    async fn refresh_keeps_refresh_token_when_not_rotated() {
        let tokens = refresh_with(
            StatusCode::OK,
            json!({"access_token": "new-access", "token_type": "Bearer", "expires_in": 3599}),
        )
        .await
        .unwrap();
        assert_eq!(tokens.refresh_token.as_deref(), Some("old-refresh"));
        assert_eq!(tokens.scopes, ["read"]);
    }

    #[tokio::test]
    async fn refresh_with_revoked_grant_requires_reauth() {
        let error = refresh_with(StatusCode::BAD_REQUEST, json!({"error": "invalid_grant"}))
            .await
            .unwrap_err();
        assert!(matches!(error, OAuth2Error::ReauthRequired));
    }

    #[test]
    fn scopes_accept_spaces_and_commas() {
        assert_eq!(parse_scopes("repo,read:user"), ["repo", "read:user"]);
        assert_eq!(parse_scopes("a b  c"), ["a", "b", "c"]);
        assert!(parse_scopes("").is_empty());
    }

    #[test]
    fn scope_field_accepts_string_and_array() {
        let text: ScopeField = serde_json::from_str(r#""repo,read:user""#).unwrap();
        assert_eq!(text.into_scopes(), ["repo", "read:user"]);
        let list: ScopeField = serde_json::from_str(r#"["read","write"]"#).unwrap();
        assert_eq!(list.into_scopes(), ["read", "write"]);
    }

    #[test]
    fn constant_time_eq_compares_content_and_length() {
        assert!(constant_time_eq(b"abc", b"abc"));
        assert!(!constant_time_eq(b"abc", b"abd"));
        assert!(!constant_time_eq(b"abc", b"ab"));
    }
}
