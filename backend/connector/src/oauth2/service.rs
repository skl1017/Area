use std::{sync::Arc, time::Duration};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::{RngCore, rngs::OsRng};
use reqwest::{
    Client,
    header::{ACCEPT, AUTHORIZATION, USER_AGENT},
};
use sea_orm::{DatabaseConnection, DatabaseTransaction, TransactionTrait};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use sha2::{Digest, Sha256};
use tokio::sync::Semaphore;
use uuid::Uuid;

use super::{
    config::{ClientAuthMethod, OAuth2ProviderConfig},
    crypto::TokenCipher,
    error::OAuth2Error,
    refresh_locks::RefreshLocks,
};
use crate::db::{
    ConnectionRepo, ConnectionTokens, MAX_CONCURRENT_REFRESHES, NewOAuthState, OAuthStateRepo,
};

const STATE_TTL: Duration = Duration::from_secs(600);
// Below the 10 s request timeout of the HTTP server, so a slow provider usually
// produces a handled error. Code exchanges and refreshes still survive that
// timeout: they run in their own task (see `exchange_code`, `usable_tokens`).
const PROVIDER_TIMEOUT: Duration = Duration::from_secs(8);
// The label is cosmetic: with PROVIDER_TIMEOUT it must fit in the 10 s above.
const ACCOUNT_LABEL_TIMEOUT: Duration = Duration::from_millis(1500);

#[derive(Clone)]
pub struct OAuth2Service {
    db: DatabaseConnection,
    http: Client,
    cipher: TokenCipher,
    refresh_locks: Arc<RefreshLocks>,
    refresh_slots: Arc<Semaphore>,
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

impl StoredConnection {
    /// A rejected token that is no longer the stored one was already replaced.
    fn is_usable(&self, rejected_token: Option<&str>) -> bool {
        !self.needs_refresh && rejected_token != Some(self.tokens.access_token.as_str())
    }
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
            refresh_slots: Arc::new(Semaphore::new(MAX_CONCURRENT_REFRESHES)),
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

    /// Completes an authorization. It runs in its own task, awaited here: the
    /// state and the code are single use, so a request cancelled halfway must
    /// not lose the tokens the provider returned.
    pub async fn exchange_code(
        &self,
        provider: &OAuth2ProviderConfig,
        state: &str,
        code: &str,
        browser_nonce: Option<&str>,
    ) -> Result<CallbackResult, OAuth2Error> {
        let service = self.clone();
        let provider = provider.clone();
        let state = state.to_owned();
        let code = code.to_owned();
        let browser_nonce = browser_nonce.map(str::to_owned);
        tokio::spawn(async move {
            service
                .exchange_and_store(&provider, &state, &code, browser_nonce.as_deref())
                .await
        })
        .await
        .map_err(|_| OAuth2Error::Task)?
    }

    async fn exchange_and_store(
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
        // No `scope` means "as requested" (RFC 6749, 5.1); an empty one, as
        // GitHub sends it, means that nothing was granted.
        let scopes = response
            .scope
            .map_or_else(|| provider.scopes.clone(), ScopeField::into_scopes);
        if !grants_all(&scopes, &provider.scopes) {
            return Err(OAuth2Error::MissingScopes);
        }
        let token_set = TokenSet {
            access_token: response.access_token,
            refresh_token: response.refresh_token,
            token_type: response.token_type,
            expires_in: response.expires_in,
            scopes,
        };
        let connection_id = self
            .store_connection(pending.user_id, &provider.service_id, token_set)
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
        mut token_set: TokenSet,
    ) -> Result<Uuid, OAuth2Error> {
        let account_label = self
            .resolve_account_label(service_id, &token_set.access_token)
            .await
            .unwrap_or_default();
        let tx = self.db.begin().await?;
        let connections = ConnectionRepo::new(&tx);
        if token_set.refresh_token.is_none() {
            token_set.refresh_token = connections
                .lock_for_service(user_id, service_id)
                .await?
                .and_then(|previous| {
                    self.reusable_refresh_token(previous, user_id, &account_label)
                });
        }
        let encrypted = self.cipher.seal(
            &serde_json::to_vec(&token_set).map_err(|_| OAuth2Error::InvalidProviderResponse)?,
            &token_aad(user_id, service_id),
        )?;
        // Reconnecting a service keeps the connection id, so workflows that
        // reference it keep working.
        let connection_id = connections
            .upsert(
                user_id,
                service_id,
                &encrypted,
                &token_set.scopes,
                token_set.expires_in,
                &account_label,
            )
            .await?;
        tx.commit().await?;
        Ok(connection_id)
    }

    /// Google omits the refresh token when an account authorizes AREA again: the
    /// stored one is then still valid. It is only reused when both labels prove
    /// that it is the same account, otherwise the next refresh would silently
    /// switch the connection back to the previous account.
    fn reusable_refresh_token(
        &self,
        previous: ConnectionTokens,
        user_id: Uuid,
        account_label: &str,
    ) -> Option<String> {
        if account_label.is_empty()
            || previous.account_label != account_label
            || previous.status != "active"
        {
            return None;
        }
        let plaintext = self
            .cipher
            .unseal(&previous.tokens, &token_aad(user_id, &previous.service_id))
            .ok()?;
        serde_json::from_slice::<TokenSet>(&plaintext)
            .ok()?
            .refresh_token
    }

    async fn resolve_account_label(&self, service_id: &str, access_token: &str) -> Option<String> {
        if service_id != "github" {
            return None;
        }
        #[derive(Deserialize)]
        struct GitHubUser {
            login: String,
        }
        let response = self
            .http
            .get("https://api.github.com/user")
            .timeout(ACCOUNT_LABEL_TIMEOUT)
            .header(AUTHORIZATION, format!("Bearer {access_token}"))
            .header(ACCEPT, "application/vnd.github+json")
            .header(USER_AGENT, "AREA-connector")
            .send()
            .await
            .ok()?;
        if !response.status().is_success() {
            return None;
        }
        response
            .json::<GitHubUser>()
            .await
            .ok()
            .map(|user| user.login)
            .filter(|login| !login.is_empty())
    }

    /// `rejected_token` is the access token the provider just refused, if any:
    /// it is never returned again, whatever its expiry.
    pub async fn access_token_for_worker(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
        rejected_token: Option<&str>,
    ) -> Result<AccessToken, OAuth2Error> {
        let service_id = self
            .connections()
            .find_service_id(connection_id, user_id)
            .await?
            .ok_or(OAuth2Error::ConnectionNotFound)?;
        let provider = OAuth2ProviderConfig::from_env(&service_id)?;
        let tokens = self
            .usable_tokens(user_id, connection_id, &provider, rejected_token)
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
        rejected_token: Option<&str>,
    ) -> Result<TokenSet, OAuth2Error> {
        let row = self
            .connections()
            .find_tokens(connection_id, user_id)
            .await?
            .ok_or(OAuth2Error::ConnectionNotFound)?;
        let stored = self.decode_connection_tokens(row, user_id, provider)?;
        if stored.is_usable(rejected_token) {
            return Ok(stored.tokens);
        }
        let service = self.clone();
        let provider = provider.clone();
        let rejected_token = rejected_token.map(str::to_owned);
        tokio::spawn(async move {
            service
                .refresh_under_lock(user_id, connection_id, &provider, rejected_token.as_deref())
                .await
        })
        .await
        .map_err(|_| OAuth2Error::Task)?
    }

    /// Refreshes the tokens of a connection. Callers in this process take turns
    /// on an in-memory lock, so only one of them holds a database connection;
    /// the row lock then covers other replicas. A caller that waited sees the
    /// freshly stored tokens instead of replaying a (possibly rotated) refresh
    /// token. A slot is taken before the database connection, so refreshes never
    /// use the whole pool. When no refresh is possible (revoked grant, no refresh
    /// token), the connection moves to `paused_auth`.
    async fn refresh_under_lock(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
        provider: &OAuth2ProviderConfig,
        rejected_token: Option<&str>,
    ) -> Result<TokenSet, OAuth2Error> {
        let _turn = self.refresh_locks.lock(connection_id).await;
        let _slot = self
            .refresh_slots
            .acquire()
            .await
            .map_err(|_| OAuth2Error::Task)?;
        let tx = self.db.begin().await?;
        let row = ConnectionRepo::new(&tx)
            .lock_tokens(connection_id, user_id)
            .await?
            .ok_or(OAuth2Error::ConnectionNotFound)?;
        let stored = self.decode_connection_tokens(row, user_id, provider)?;
        if stored.is_usable(rejected_token) {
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
            Err(OAuth2Error::ReauthRequired | OAuth2Error::MissingRefreshToken) => {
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
            query.append_pair("scope", &provider.scopes.join(" "));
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

fn grants_all(granted: &[String], requested: &[String]) -> bool {
    requested
        .iter()
        .all(|scope| granted.iter().any(|granted| covers(granted, scope)))
}

/// Providers may answer with another name than the requested one: GitHub drops
/// the scopes included in a broader one, Google expands its short names.
fn covers(granted: &str, requested: &str) -> bool {
    if granted == requested {
        return true;
    }
    match requested {
        "public_repo" => return granted == "repo",
        "email" => return granted == "https://www.googleapis.com/auth/userinfo.email",
        "profile" => return granted == "https://www.googleapis.com/auth/userinfo.profile",
        _ => {}
    }
    let Some((access, resource)) = requested.split_once(':') else {
        return false;
    };
    // `repo` includes `repo:status`; `user` includes `user:email` and `read:user`.
    if granted == access || (access == "read" && granted == resource) {
        return true;
    }
    // `admin:org` includes `write:org`, which includes `read:org`.
    match granted.split_once(':') {
        Some(("admin", granted)) => matches!(access, "read" | "write") && granted == resource,
        Some(("write", granted)) => access == "read" && granted == resource,
        _ => false,
    }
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
    use std::sync::Arc;

    use reqwest::Client;
    use sea_orm::DatabaseConnection;
    use tokio::sync::Semaphore;
    use uuid::Uuid;

    use super::{
        ConnectionTokens, OAuth2Service, ScopeField, StoredConnection, TokenCipher, TokenSet,
        constant_time_eq, grants_all, parse_scopes, token_aad,
    };

    fn scopes(value: &str) -> Vec<String> {
        parse_scopes(value)
    }

    #[test]
    fn missing_scope_is_detected() {
        assert!(grants_all(&scopes("repo read:user"), &scopes("repo")));
        assert!(!grants_all(&scopes("openid"), &scopes("openid gmail.send")));
        assert!(!grants_all(&[], &scopes("repo")));
        assert!(grants_all(&[], &[]));
    }

    #[test]
    fn provider_scope_aliases_are_accepted() {
        assert!(grants_all(
            &scopes("repo user admin:org"),
            &scopes("public_repo repo:status read:user user:email read:org write:org")
        ));
        assert!(grants_all(
            &scopes("https://www.googleapis.com/auth/userinfo.email"),
            &scopes("email")
        ));
        assert!(!grants_all(&scopes("read:org"), &scopes("write:org")));
        assert!(!grants_all(&scopes("public_repo"), &scopes("repo")));
    }

    #[test]
    fn refresh_token_is_only_reused_for_the_same_active_account() {
        let service = OAuth2Service {
            db: DatabaseConnection::Disconnected,
            http: Client::new(),
            cipher: TokenCipher::new([0; 32]),
            refresh_locks: Arc::default(),
            refresh_slots: Arc::new(Semaphore::new(1)),
        };
        let user_id = Uuid::new_v4();
        let reuse = |stored_label: &str, status: &str, new_label: &str| {
            let tokens = br#"{"access_token":"a","refresh_token":"r","token_type":"bearer","expires_in":null,"scopes":[]}"#;
            let previous = ConnectionTokens {
                service_id: "gmail".into(),
                status: status.into(),
                account_label: stored_label.into(),
                scopes: vec![],
                needs_refresh: false,
                tokens: service
                    .cipher
                    .seal(tokens, &token_aad(user_id, "gmail"))
                    .unwrap(),
            };
            service.reusable_refresh_token(previous, user_id, new_label)
        };
        assert_eq!(reuse("me", "active", "me").as_deref(), Some("r"));
        assert_eq!(reuse("me", "active", "other"), None);
        assert_eq!(reuse("", "active", ""), None);
        assert_eq!(reuse("me", "paused_auth", "me"), None);
    }

    #[test]
    fn rejected_token_is_not_usable_unless_already_replaced() {
        let mut stored = StoredConnection {
            service_id: "github".into(),
            scopes: vec![],
            needs_refresh: false,
            tokens: TokenSet {
                access_token: "current".into(),
                refresh_token: None,
                token_type: "bearer".into(),
                expires_in: None,
                scopes: vec![],
            },
        };
        assert!(stored.is_usable(None));
        assert!(stored.is_usable(Some("older")));
        assert!(!stored.is_usable(Some("current")));
        stored.needs_refresh = true;
        assert!(!stored.is_usable(Some("older")));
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
