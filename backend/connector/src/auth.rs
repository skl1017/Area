use std::{
    env,
    sync::Arc,
    time::{Duration, Instant, SystemTime, UNIX_EPOCH},
};

use base64::{Engine, engine::general_purpose::URL_SAFE_NO_PAD};
use ed25519_dalek::{Signature, Verifier, VerifyingKey};
use reqwest::Client;
use serde::Deserialize;
use tokio::sync::RwLock;
use url::Url;
use uuid::Uuid;

const JWKS_CACHE_TTL: Duration = Duration::from_secs(300);

#[derive(Clone)]
pub struct JwtVerifier {
    client: Client,
    jwks_url: Url,
    issuer: Option<String>,
    audience: String,
    cached_keys: Arc<RwLock<Option<CachedKeys>>>,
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
    Unavailable,
}

impl JwtVerifier {
    pub fn from_env() -> Result<Self, String> {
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
        })
    }

    pub async fn user_id(&self, authorization: Option<&str>) -> Result<Uuid, JwtError> {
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
        let valid_audience = match claims.aud {
            Audience::One(audience) => audience == self.audience,
            Audience::Many(audiences) => {
                audiences.iter().any(|audience| audience == &self.audience)
            }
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
        Uuid::parse_str(&claims.sub).map_err(|_| JwtError::Invalid)
    }

    async fn keys_for(&self, kid: &str) -> Result<Vec<Jwk>, JwtError> {
        if let Some(cached) = self.cached_keys.read().await.as_ref()
            && cached.expires_at > Instant::now()
            && cached.keys.iter().any(|key| key.kid == kid)
        {
            return Ok(cached.keys.clone());
        }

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
        if !jwks.keys.iter().any(|key| key.kid == kid) {
            return Err(JwtError::Invalid);
        }
        *self.cached_keys.write().await = Some(CachedKeys {
            expires_at: Instant::now() + JWKS_CACHE_TTL,
            keys: jwks.keys.clone(),
        });
        Ok(jwks.keys)
    }
}

fn decode_json<T: for<'de> Deserialize<'de>>(segment: &str) -> Result<T, JwtError> {
    let decoded = URL_SAFE_NO_PAD
        .decode(segment)
        .map_err(|_| JwtError::Invalid)?;
    serde_json::from_slice(&decoded).map_err(|_| JwtError::Invalid)
}
