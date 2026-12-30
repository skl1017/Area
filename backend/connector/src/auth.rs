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
// After a failed download, requests do not wait for auth-service again until
// this delay has passed.
const JWKS_FAILURE_COOLDOWN: Duration = Duration::from_secs(5);
// How long expired keys may still be used while auth-service is unreachable.
const JWKS_MAX_STALE: Duration = Duration::from_secs(3600);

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
    fetches: Arc<Mutex<Fetches>>,
}

#[derive(Default)]
struct Fetches {
    last_success: Option<Instant>,
    last_failure: Option<Instant>,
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
pub enum JwtError {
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
            fetches: Arc::default(),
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
        let mut fetches = self.fetches.lock().await;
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
            && fetches
                .last_success
                .is_some_and(|at| at.elapsed() < JWKS_REFETCH_COOLDOWN)
        {
            return Err(JwtError::Invalid);
        }
        if fetches
            .last_failure
            .is_some_and(|at| at.elapsed() < JWKS_FAILURE_COOLDOWN)
        {
            return self.stale_keys_with(kid).await;
        }
        let Some(jwks) = self.download_jwks().await else {
            fetches.last_failure = Some(Instant::now());
            return self.stale_keys_with(kid).await;
        };
        *fetches = Fetches {
            last_success: Some(Instant::now()),
            last_failure: None,
        };
        *self.cached_keys.write().await = Some(CachedKeys {
            expires_at: Instant::now() + JWKS_CACHE_TTL,
            keys: jwks.keys.clone(),
        });
        if !jwks.keys.iter().any(|key| key.kid == kid) {
            return Err(JwtError::Invalid);
        }
        Ok(jwks.keys)
    }

    async fn download_jwks(&self) -> Option<Jwks> {
        let response = self.client.get(self.jwks_url.clone()).send().await.ok()?;
        if !response.status().is_success() {
            return None;
        }
        response.json().await.ok()
    }

    async fn fresh_keys_with(&self, kid: &str) -> Option<Vec<Jwk>> {
        self.keys_expired_for_less_than(Duration::ZERO, kid).await
    }

    /// auth-service is unreachable: a key it published recently is still trusted.
    async fn stale_keys_with(&self, kid: &str) -> Result<Vec<Jwk>, JwtError> {
        self.keys_expired_for_less_than(JWKS_MAX_STALE, kid)
            .await
            .ok_or(JwtError::Unavailable)
    }

    async fn keys_expired_for_less_than(&self, grace: Duration, kid: &str) -> Option<Vec<Jwk>> {
        self.cached_keys
            .read()
            .await
            .as_ref()
            .filter(|cached| {
                cached.expires_at + grace > Instant::now()
                    && cached.keys.iter().any(|key| key.kid == kid)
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

    pub async fn user_id(&self, authorization: Option<&str>) -> Result<Uuid, JwtError> {
        match &self.verifier {
            Some(verifier) => verifier.user_id(authorization).await,
            None => Ok(Uuid::from_u128(1)),
        }
    }

    pub async fn authorize_worker_credentials(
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
    use std::{
        sync::{
            Arc,
            atomic::{AtomicUsize, Ordering},
        },
        time::{Duration, Instant},
    };

    use axum::{Router, http::StatusCode, routing::get};
    use reqwest::Client;
    use tokio::sync::RwLock;

    use super::{
        Authenticator, CachedKeys, JWKS_MAX_STALE, Jwk, JwtError, JwtVerifier,
        development_bypass_enabled, service_claims_authorize,
    };

    /// A verifier whose cached key `known` expired `expired_for` ago, in front of
    /// an auth-service that only answers 503. Also returns its request count.
    async fn verifier_without_auth(expired_for: Duration) -> (JwtVerifier, Arc<AtomicUsize>) {
        let calls = Arc::new(AtomicUsize::new(0));
        let counter = Arc::clone(&calls);
        let app = Router::new().route(
            "/jwks",
            get(move || async move {
                counter.fetch_add(1, Ordering::SeqCst);
                StatusCode::SERVICE_UNAVAILABLE
            }),
        );
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
        let address = listener.local_addr().unwrap();
        tokio::spawn(async move { axum::serve(listener, app).await });
        let verifier = JwtVerifier {
            client: Client::new(),
            jwks_url: format!("http://{address}/jwks").parse().unwrap(),
            issuer: None,
            audience: "area-api".into(),
            cached_keys: Arc::new(RwLock::new(Some(CachedKeys {
                expires_at: Instant::now().checked_sub(expired_for).unwrap(),
                keys: vec![Jwk {
                    kty: "OKP".into(),
                    crv: "Ed25519".into(),
                    kid: "known".into(),
                    x: String::new(),
                    alg: None,
                    key_use: None,
                }],
            }))),
            fetches: Arc::default(),
        };
        (verifier, calls)
    }

    #[tokio::test]
    async fn known_keys_survive_an_auth_outage_without_repeated_downloads() {
        let (verifier, calls) = verifier_without_auth(Duration::from_secs(1)).await;
        for _ in 0..3 {
            assert!(verifier.keys_for("known").await.is_ok());
        }
        assert!(matches!(
            verifier.keys_for("unknown").await,
            Err(JwtError::Unavailable)
        ));
        assert_eq!(calls.load(Ordering::SeqCst), 1);
    }

    #[tokio::test]
    async fn keys_expired_for_too_long_are_refused() {
        let (verifier, _) = verifier_without_auth(JWKS_MAX_STALE + Duration::from_secs(1)).await;
        assert!(matches!(
            verifier.keys_for("known").await,
            Err(JwtError::Unavailable)
        ));
    }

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
