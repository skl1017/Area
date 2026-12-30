use std::{
    env,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use reqwest::Client;
use serde::Deserialize;
use tokio::sync::{Mutex, RwLock};
use url::Url;
use uuid::Uuid;

const JWKS_CACHE_TTL: Duration = Duration::from_secs(300);
// Minimum delay between two JWKS downloads triggered by an unknown `kid`, so a
// forged token cannot make the connector flood auth-service.
const JWKS_REFETCH_COOLDOWN: Duration = Duration::from_secs(30);

#[derive(Clone)]
pub struct Authenticator {
    verifier: Option<JwtVerifier>,
}

#[derive(Clone)]
struct JwtVerifier {
    client: Client,
    jwks_url: Url,
    issuer: Option<String>,
    audience: String,
    cached_keys: Arc<RwLock<Option<CachedKeys>>>,
    last_fetch: Arc<Mutex<Option<Instant>>>,
}

#[derive(Clone)]
struct CachedKeys {
    expires_at: Instant,
    keys: Vec<Jwk>,
}

#[derive(Clone, Deserialize)]
struct Jwk {
    kty: String,
    crv: String,
    kid: String,
    x: String,
    alg: Option<String>,
    #[serde(rename = "use")]
    key_use: Option<String>,
}

#[derive(Deserialize)]
struct Jwks {
    keys: Vec<Jwk>,
}

#[derive(Deserialize)]
struct JwtHeader {
    alg: String,
    kid: String,
}

#[derive(Deserialize)]
struct Claims {
    sub: String,
    iss: String,
    aud: Audience,
    exp: u64,
    nbf: Option<u64>,
    #[serde(default)]
    scope: Option<String>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Audience {
    One(String),
    Many(Vec<String>),
}

#[derive(Debug)]
pub(crate) enum JwtError {
    Invalid,
    Forbidden,
    Unavailable,
}

impl JwtVerifier {
    fn from_env() -> Result<Self, String> {
        let jwks_url = env::var("AUTH_JWKS_URL")
            .unwrap_or_else(|_| "http://auth:8080/.well-known/jwks.json".into());
        let jwks_url = Url::parse(&jwks_url).map_err(|_| "invalid AUTH_JWKS_URL".to_owned())?;
        let client = Client::builder()
            .timeout(Duration::from_secs(3))
            .build()
            .map_err(|_| "cannot initialize JWKS HTTP client".to_owned())?;
        Ok(Self {
            client,
            jwks_url,
            issuer: env::var("AUTH_ISSUER")
                .ok()
                .filter(|value| !value.is_empty()),
            audience: env::var("JWT_AUDIENCE").unwrap_or_else(|_| "area-api".into()),
            cached_keys: Arc::new(RwLock::new(None)),
            last_fetch: Arc::new(Mutex::new(None)),
        })
    }

    pub async fn user_id(&self, authorization: Option<&str>) -> Result<Uuid, JwtError> {
        let claims = self.verify_claims(authorization, &self.audience).await?;
        Uuid::parse_str(&claims.sub).map_err(|_| JwtError::Invalid)
    }

    async fn require_service_scope(
        &self,
        authorization: Option<&str>,
        audience: &str,
        subject: &str,
        scope: &str,
    ) -> Result<(), JwtError> {
        let claims = self.verify_claims(authorization, audience).await?;
        if !service_claims_authorize(&claims.sub, claims.scope.as_deref(), subject, scope) {
            return Err(JwtError::Forbidden);
        }
        Ok(())
    }

    async fn verify_claims(
        &self,
        authorization: Option<&str>,
        expected_audience: &str,
    ) -> Result<Claims, JwtError> {
        let token = authorization
            .and_then(|value| value.split_once(' '))
            .filter(|(scheme, token)| scheme.eq_ignore_ascii_case("bearer") && !token.is_empty())
            .map(|(_, token)| token)
            .ok_or(JwtError::Invalid)?;
        let mut segments = token.split('.');
        let header_segment = segments.next().ok_or(JwtError::Invalid)?;
        let claims_segment = segments.next().ok_or(JwtError::Invalid)?;
        let signature_segment = segments.next().ok_or(JwtError::Invalid)?;
        if segments.next().is_some() {
            return Err(JwtError::Invalid);
        }

        let header: JwtHeader = decode_json(header_segment)?;
        if header.alg != "EdDSA" || header.kid.is_empty() {
            return Err(JwtError::Invalid);
        }
        let claims: Claims = decode_json(claims_segment)?;
        let keys = self.keys_for(&header.kid).await?;
        let key = keys
            .iter()
            .find(|key| {
                key.kid == header.kid
                    && key.kty == "OKP"
                    && key.crv == "Ed25519"
                    && key.alg.as_deref().is_none_or(|alg| alg == "EdDSA")
                    && key.key_use.as_deref().is_none_or(|usage| usage == "sig")
            })
            .ok_or(JwtError::Invalid)?;
        let public_key: [u8; 32] = URL_SAFE_NO_PAD
            .decode(&key.x)
            .map_err(|_| JwtError::Invalid)?
            .try_into()
            .map_err(|_| JwtError::Invalid)?;
        let verifying_key = VerifyingKey::from_bytes(&public_key).map_err(|_| JwtError::Invalid)?;
        let signature = Signature::from_slice(
            &URL_SAFE_NO_PAD
                .decode(signature_segment)
                .map_err(|_| JwtError::Invalid)?,
        )
        .map_err(|_| JwtError::Invalid)?;
        let signed_payload = format!("{header_segment}.{claims_segment}");
        verifying_key
            .verify(signed_payload.as_bytes(), &signature)
            .map_err(|_| JwtError::Invalid)?;

        let now = SystemTime::now()
            .duration_since(UNIX_EPOCH)
            .map_err(|_| JwtError::Invalid)?
            .as_secs();
        let valid_audience = match &claims.aud {
            Audience::One(audience) => audience == expected_audience,
            Audience::Many(audiences) => audiences
                .iter()
                .any(|audience| audience == expected_audience),
        };
        if !valid_audience
            || self
                .issuer
                .as_deref()
                .is_some_and(|issuer| issuer != claims.iss)
            || claims.exp <= now
            || claims.nbf.is_some_and(|not_before| not_before > now)
        {
            return Err(JwtError::Invalid);
        }
        Ok(claims)
    }

    async fn keys_for(&self, kid: &str) -> Result<Vec<Jwk>, JwtError> {
        if let Some(keys) = self.fresh_keys_with(kid).await {
            return Ok(keys);
        }

        // One download at a time; whoever waited re-checks the cache first.
        let mut last_fetch = self.last_fetch.lock().await;
        if let Some(keys) = self.fresh_keys_with(kid).await {
            return Ok(keys);
        }
        let cache_is_fresh = self
            .cached_keys
            .read()
            .await
            .as_ref()
            .is_some_and(|cached| cached.expires_at > Instant::now());
        if cache_is_fresh
            && last_fetch.is_some_and(|fetched_at| fetched_at.elapsed() < JWKS_REFETCH_COOLDOWN)
        {
            return Err(JwtError::Invalid);
        }
        *last_fetch = Some(Instant::now());

        let response = self
            .client
            .get(self.jwks_url.clone())
            .send()
            .await
            .map_err(|_| JwtError::Unavailable)?;
        if !response.status().is_success() {
            return Err(JwtError::Unavailable);
        }
        let jwks: Jwks = response.json().await.map_err(|_| JwtError::Unavailable)?;
        *self.cached_keys.write().await = Some(CachedKeys {
            expires_at: Instant::now() + JWKS_CACHE_TTL,
            keys: jwks.keys.clone(),
        });
        if !jwks.keys.iter().any(|key| key.kid == kid) {
            return Err(JwtError::Invalid);
        }
        Ok(jwks.keys)
    }

    async fn fresh_keys_with(&self, kid: &str) -> Option<Vec<Jwk>> {
        self.cached_keys
            .read()
            .await
            .as_ref()
            .filter(|cached| {
                cached.expires_at > Instant::now() && cached.keys.iter().any(|key| key.kid == kid)
            })
            .map(|cached| cached.keys.clone())
    }
}

impl Authenticator {
    pub fn from_env() -> Result<Self, String> {
        let development_bypass = development_bypass_enabled(
            env::var("APP_ENV").ok().as_deref(),
            env::var("CONNECTOR_DEV_AUTH_BYPASS").ok().as_deref(),
        )?;
        let verifier = if development_bypass {
            None
        } else {
            Some(JwtVerifier::from_env()?)
        };
        Ok(Self { verifier })
    }

    pub(crate) async fn user_id(&self, authorization: Option<&str>) -> Result<Uuid, JwtError> {
        match &self.verifier {
            Some(verifier) => verifier.user_id(authorization).await,
            None => Ok(Uuid::from_u128(1)),
        }
    }

    #[cfg(any(test, feature = "test-support"))]
    pub fn development_user() -> Self {
        Self { verifier: None }
    }

    #[cfg(any(test, feature = "test-support"))]
    pub fn jwt_required() -> Self {
        Self {
            verifier: Some(JwtVerifier::from_env().expect("JWKS HTTP client")),
        }
    }

    pub(crate) async fn authorize_worker_credentials(
        &self,
        authorization: Option<&str>,
    ) -> Result<(), JwtError> {
        // Development bypass (APP_ENV=development only): no verifier, no check.
        let Some(verifier) = self.verifier.as_ref() else {
            return Ok(());
        };
        verifier
            .require_service_scope(
                authorization,
                "connector-service",
                "svc:worker",
                "credentials:read",
            )
            .await
    }
}

fn service_claims_authorize(
    token_subject: &str,
    token_scopes: Option<&str>,
    expected_subject: &str,
    required_scope: &str,
) -> bool {
    token_subject == expected_subject
        && token_scopes.is_some_and(|scopes| {
            scopes
                .split_whitespace()
                .any(|scope| scope == required_scope)
        })
}

fn development_bypass_enabled(
    app_environment: Option<&str>,
    bypass_setting: Option<&str>,
) -> Result<bool, String> {
    match bypass_setting {
        None | Some("false") => Ok(false),
        Some("true") if app_environment == Some("development") => Ok(true),
        Some("true") => Err("CONNECTOR_DEV_AUTH_BYPASS requires APP_ENV=development".into()),
        Some(_) => Err("CONNECTOR_DEV_AUTH_BYPASS must be true or false".into()),
    }
}

fn decode_json<T: for<'de> Deserialize<'de>>(segment: &str) -> Result<T, JwtError> {
    let decoded = URL_SAFE_NO_PAD
        .decode(segment)
        .map_err(|_| JwtError::Invalid)?;
    serde_json::from_slice(&decoded).map_err(|_| JwtError::Invalid)
}

#[cfg(test)]
mod tests {
    use super::{Authenticator, development_bypass_enabled, service_claims_authorize};

    #[test]
    fn development_bypass_requires_explicit_development_environment() {
        assert!(!development_bypass_enabled(None, None).unwrap());
        assert!(development_bypass_enabled(Some("development"), Some("true")).unwrap());
        assert!(development_bypass_enabled(Some("production"), Some("true")).is_err());
        assert!(development_bypass_enabled(Some("development"), Some("yes")).is_err());
    }

    #[tokio::test]
    async fn development_bypass_also_authorizes_internal_calls() {
        let auth = Authenticator { verifier: None };
        assert!(auth.authorize_worker_credentials(None).await.is_ok());
    }

    #[test]
    fn service_token_requires_worker_subject_and_requested_scope() {
        assert!(service_claims_authorize(
            "svc:worker",
            Some("credentials:read workflows:read"),
            "svc:worker",
            "credentials:read"
        ));
        assert!(!service_claims_authorize(
            "svc:worker",
            Some("workflows:read"),
            "svc:worker",
            "credentials:read"
        ));
        assert!(!service_claims_authorize(
            "svc:workflow-service",
            Some("credentials:read"),
            "svc:worker",
            "credentials:read"
        ));
    }
}
