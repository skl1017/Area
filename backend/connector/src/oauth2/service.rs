use std::time::Duration;

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use rand::{RngCore, rngs::OsRng};
use reqwest::{Client, header::ACCEPT};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use sqlx::{PgPool, Row, postgres::PgRow};
use uuid::Uuid;

use super::{
    config::{ClientAuthMethod, OAuth2ProviderConfig},
    crypto::{EncryptedData, TokenCipher},
    error::OAuth2Error,
};

const STATE_TTL: Duration = Duration::from_secs(600);

#[derive(Clone)]
pub struct OAuth2Service {
    pool: PgPool,
    http: Client,
    cipher: TokenCipher,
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
    scope: Option<String>,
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
    pub fn from_env(pool: PgPool) -> Result<Self, OAuth2Error> {
        let http = Client::builder()
            .timeout(Duration::from_secs(15))
            .build()
            .map_err(|_| OAuth2Error::InvalidConfiguration("HTTP client".into()))?;
        Ok(Self {
            pool,
            http,
            cipher: TokenCipher::from_env()?,
        })
    }

    pub async fn authorization_url(
        &self,
        user_id: Uuid,
        provider: &OAuth2ProviderConfig,
        client_redirect_uri: &str,
    ) -> Result<String, OAuth2Error> {
        let (state, verifier) = self
            .create_authorization_state(user_id, provider, client_redirect_uri)
            .await?;
        Ok(build_authorization_url(
            provider,
            &state,
            verifier.as_deref(),
        ))
    }

    async fn create_authorization_state(
        &self,
        user_id: Uuid,
        provider: &OAuth2ProviderConfig,
        client_redirect_uri: &str,
    ) -> Result<(String, Option<String>), OAuth2Error> {
        let mut state_bytes = [0_u8; 32];
        OsRng.fill_bytes(&mut state_bytes);
        let state = URL_SAFE_NO_PAD.encode(state_bytes);
        let state_hash = Sha256::digest(state.as_bytes()).to_vec();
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

        sqlx::query("DELETE FROM oauth_states WHERE expires_at <= NOW()")
            .execute(&self.pool)
            .await?;
        sqlx::query(
            "INSERT INTO oauth_states \
             (state_hash, user_id, service_id, client_redirect_uri, verifier_ciphertext, verifier_nonce, verifier_wrapped_key, verifier_key_nonce, expires_at) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, NOW() + ($9 * INTERVAL '1 second'))",
        )
        .bind(&state_hash)
        .bind(user_id)
        .bind(&provider.service_id)
        .bind(client_redirect_uri)
        .bind(encrypted_verifier.as_ref().map(|value| value.ciphertext.clone()))
        .bind(encrypted_verifier.as_ref().map(|value| value.nonce.clone()))
        .bind(encrypted_verifier.as_ref().map(|value| value.wrapped_key.clone()))
        .bind(encrypted_verifier.as_ref().map(|value| value.key_nonce.clone()))
        .bind(STATE_TTL.as_secs() as i64)
        .execute(&self.pool)
        .await?;
        Ok((state, verifier))
    }

    pub async fn pending_redirect_uri(
        &self,
        service_id: &str,
        state: &str,
    ) -> Result<String, OAuth2Error> {
        let state_hash = Sha256::digest(state.as_bytes()).to_vec();
        sqlx::query_scalar(
            "SELECT client_redirect_uri FROM oauth_states \
             WHERE state_hash = $1 AND service_id = $2 AND expires_at > NOW()",
        )
        .bind(state_hash)
        .bind(service_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(OAuth2Error::InvalidState)
    }

    pub async fn consume_state(
        &self,
        service_id: &str,
        state: &str,
    ) -> Result<String, OAuth2Error> {
        let state_hash = Sha256::digest(state.as_bytes()).to_vec();
        sqlx::query_scalar(
            "DELETE FROM oauth_states WHERE state_hash = $1 AND service_id = $2 AND expires_at > NOW() \
             RETURNING client_redirect_uri",
        )
        .bind(state_hash)
        .bind(service_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(OAuth2Error::InvalidState)
    }

    pub async fn exchange_code(
        &self,
        provider: &OAuth2ProviderConfig,
        state: &str,
        code: &str,
    ) -> Result<CallbackResult, OAuth2Error> {
        if code.is_empty() {
            return Err(OAuth2Error::MissingCode);
        }
        let pending = self.take_authorization_state(provider, state).await?;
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
            .as_deref()
            .map(parse_scopes)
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
    ) -> Result<PendingAuthorization, OAuth2Error> {
        let state_hash = Sha256::digest(state.as_bytes()).to_vec();
        let row = sqlx::query(
            "DELETE FROM oauth_states WHERE state_hash = $1 AND expires_at > NOW() \
             RETURNING user_id, service_id, client_redirect_uri, verifier_ciphertext, verifier_nonce, verifier_wrapped_key, verifier_key_nonce",
        )
        .bind(&state_hash)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(OAuth2Error::InvalidState)?;
        let user_id: Uuid = row.try_get("user_id")?;
        let service_id: String = row.try_get("service_id")?;
        let client_redirect_uri: String = row.try_get("client_redirect_uri")?;
        if service_id != provider.service_id {
            return Err(OAuth2Error::ProviderMismatch);
        }
        let verifier = self.decrypt_verifier(&row, &state_hash)?;
        Ok(PendingAuthorization {
            user_id,
            client_redirect_uri,
            verifier,
        })
    }

    fn decrypt_verifier(
        &self,
        row: &PgRow,
        state_hash: &[u8],
    ) -> Result<Option<String>, OAuth2Error> {
        let verifier_ciphertext: Option<Vec<u8>> = row.try_get("verifier_ciphertext")?;
        match verifier_ciphertext {
            Some(ciphertext) => {
                let encrypted = EncryptedData {
                    ciphertext,
                    nonce: row.try_get("verifier_nonce")?,
                    wrapped_key: row.try_get("verifier_wrapped_key")?,
                    key_nonce: row.try_get("verifier_key_nonce")?,
                };
                Ok(Some(
                    String::from_utf8(self.cipher.unseal(&encrypted, state_hash)?)
                        .map_err(|_| OAuth2Error::InvalidStoredData)?,
                ))
            }
            None => Ok(None),
        }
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
        let connection_id = Uuid::new_v4();
        sqlx::query(
            "INSERT INTO oauth_connections \
             (id, user_id, service_id, encrypted_tokens, token_nonce, wrapped_data_key, data_key_nonce, scopes, expires_at) \
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, CASE WHEN $9::BIGINT IS NULL THEN NULL ELSE NOW() + ($9 * INTERVAL '1 second') END)",
        )
        .bind(connection_id).bind(user_id).bind(service_id)
        .bind(encrypted.ciphertext).bind(encrypted.nonce)
        .bind(encrypted.wrapped_key).bind(encrypted.key_nonce)
        .bind(&token_set.scopes).bind(token_set.expires_in)
        .execute(&self.pool).await?;
        Ok(connection_id)
    }

    pub async fn refresh_access_token(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
        provider: &OAuth2ProviderConfig,
    ) -> Result<(), OAuth2Error> {
        let stored = self
            .load_connection_tokens(user_id, connection_id, provider)
            .await?;
        let refreshed_tokens = self.refresh_token_set(provider, &stored).await?;
        self.store_refreshed_tokens(
            user_id,
            connection_id,
            &stored.service_id,
            &refreshed_tokens,
        )
        .await
    }

    pub async fn access_token_for_worker(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
    ) -> Result<AccessToken, OAuth2Error> {
        let service_id: String = sqlx::query_scalar(
            "SELECT service_id FROM oauth_connections WHERE id = $1 AND user_id = $2",
        )
        .bind(connection_id)
        .bind(user_id)
        .fetch_optional(&self.pool)
        .await?
        .ok_or(OAuth2Error::ConnectionNotFound)?;
        let provider = OAuth2ProviderConfig::from_env(&service_id)?;
        let stored = self
            .load_connection_tokens(user_id, connection_id, &provider)
            .await?;
        let tokens = if stored.needs_refresh {
            let refreshed = self.refresh_token_set(&provider, &stored).await?;
            self.store_refreshed_tokens(user_id, connection_id, &service_id, &refreshed)
                .await?;
            refreshed
        } else {
            stored.tokens
        };
        Ok(AccessToken {
            access_token: tokens.access_token,
            token_type: tokens.token_type,
        })
    }

    async fn load_connection_tokens(
        &self,
        user_id: Uuid,
        connection_id: Uuid,
        provider: &OAuth2ProviderConfig,
    ) -> Result<StoredConnection, OAuth2Error> {
        let row = sqlx::query(
            "SELECT service_id, encrypted_tokens, token_nonce, wrapped_data_key, data_key_nonce, scopes, \
             COALESCE(expires_at <= NOW() + INTERVAL '30 seconds', FALSE) AS needs_refresh \
             FROM oauth_connections WHERE id = $1 AND user_id = $2",
        )
        .bind(connection_id).bind(user_id).fetch_optional(&self.pool).await?
        .ok_or(OAuth2Error::InvalidState)?;
        let service_id: String = row.try_get("service_id")?;
        if service_id != provider.service_id {
            return Err(OAuth2Error::ProviderMismatch);
        }
        let scopes = row.try_get("scopes")?;
        let needs_refresh = row.try_get("needs_refresh")?;
        let encrypted = EncryptedData {
            ciphertext: row.try_get("encrypted_tokens")?,
            nonce: row.try_get("token_nonce")?,
            wrapped_key: row.try_get("wrapped_data_key")?,
            key_nonce: row.try_get("data_key_nonce")?,
        };
        let tokens: TokenSet = serde_json::from_slice(
            &self
                .cipher
                .unseal(&encrypted, &token_aad(user_id, &service_id))?,
        )
        .map_err(|_| OAuth2Error::InvalidStoredData)?;
        Ok(StoredConnection {
            service_id,
            scopes,
            needs_refresh,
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
            .as_deref()
            .map(parse_scopes)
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
        user_id: Uuid,
        connection_id: Uuid,
        service_id: &str,
        token_set: &TokenSet,
    ) -> Result<(), OAuth2Error> {
        let encrypted = self.cipher.seal(
            &serde_json::to_vec(&token_set).map_err(|_| OAuth2Error::InvalidProviderResponse)?,
            &token_aad(user_id, service_id),
        )?;
        sqlx::query(
            "UPDATE oauth_connections SET encrypted_tokens = $1, token_nonce = $2, wrapped_data_key = $3, data_key_nonce = $4, \
             scopes = $5, expires_at = CASE WHEN $6::BIGINT IS NULL THEN NULL ELSE NOW() + ($6 * INTERVAL '1 second') END, \
             status = 'active', updated_at = NOW() WHERE id = $7 AND user_id = $8",
        )
        .bind(encrypted.ciphertext).bind(encrypted.nonce)
        .bind(encrypted.wrapped_key).bind(encrypted.key_nonce)
        .bind(&token_set.scopes).bind(token_set.expires_in)
        .bind(connection_id).bind(user_id).execute(&self.pool).await?;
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
        if !response.status().is_success() {
            return Err(OAuth2Error::ProviderRequest);
        }
        let response: TokenResponse = response
            .json()
            .await
            .map_err(|_| OAuth2Error::InvalidProviderResponse)?;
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
    value.split_whitespace().map(str::to_owned).collect()
}

fn token_aad(user_id: Uuid, service_id: &str) -> Vec<u8> {
    format!("{user_id}:{service_id}").into_bytes()
}
