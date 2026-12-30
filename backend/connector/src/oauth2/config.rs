use std::env;

use url::Url;

use super::error::OAuth2Error;

#[derive(Clone, Copy, Debug)]
pub enum ClientAuthMethod {
    ClientSecretPost,
    ClientSecretBasic,
    None,
}

#[derive(Clone, Debug)]
pub struct OAuth2ProviderConfig {
    pub service_id: String,
    pub client_id: String,
    pub client_secret: Option<String>,
    pub authorization_url: Url,
    pub token_url: Url,
    pub redirect_uri: Url,
    pub scopes: Vec<String>,
    pub pkce_enabled: bool,
    pub client_auth_method: ClientAuthMethod,
}

impl OAuth2ProviderConfig {
    pub fn from_env(service_id: &str) -> Result<Self, OAuth2Error> {
        let mut bytes = service_id.bytes();
        if service_id.len() > 64
            || !bytes.next().is_some_and(|byte| byte.is_ascii_lowercase())
            || !bytes.all(|byte| byte.is_ascii_lowercase() || byte.is_ascii_digit() || byte == b'_')
        {
            return Err(OAuth2Error::ProviderNotFound);
        }
        let prefix = format!("OAUTH2_{}", service_id.to_ascii_uppercase());
        // Checked first: without a client ID the service is simply not configured.
        let client_id = env::var(format!("{prefix}_CLIENT_ID"))
            .ok()
            .filter(|value| !value.is_empty())
            .ok_or(OAuth2Error::ProviderNotFound)?;
        let authorization_url = parse_url(&prefix, "AUTHORIZATION_URL")?;
        let token_url = parse_url(&prefix, "TOKEN_URL")?;
        let redirect_uri = parse_url(&prefix, "REDIRECT_URI")?;
        let client_secret = env::var(format!("{prefix}_CLIENT_SECRET"))
            .ok()
            .filter(|value| !value.is_empty());
        let scopes = env::var(format!("{prefix}_SCOPES"))
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_owned)
            .collect();
        let pkce_enabled = env::var(format!("{prefix}_PKCE"))
            .map(|value| value != "false")
            .unwrap_or(true);
        let client_auth_method = parse_client_auth_method(&prefix)?;
        if !matches!(client_auth_method, ClientAuthMethod::None) && client_secret.is_none() {
            return Err(OAuth2Error::InvalidConfiguration(format!(
                "{prefix}_CLIENT_SECRET"
            )));
        }
        Ok(Self {
            service_id: service_id.to_owned(),
            client_id,
            client_secret,
            authorization_url,
            token_url,
            redirect_uri,
            scopes,
            pkce_enabled,
            client_auth_method,
        })
    }
}

fn parse_client_auth_method(prefix: &str) -> Result<ClientAuthMethod, OAuth2Error> {
    match env::var(format!("{prefix}_CLIENT_AUTH_METHOD"))
        .unwrap_or_else(|_| "client_secret_post".into())
        .as_str()
    {
        "client_secret_post" => Ok(ClientAuthMethod::ClientSecretPost),
        "client_secret_basic" => Ok(ClientAuthMethod::ClientSecretBasic),
        "none" => Ok(ClientAuthMethod::None),
        _ => Err(OAuth2Error::InvalidConfiguration(format!(
            "{prefix}_CLIENT_AUTH_METHOD"
        ))),
    }
}

pub(super) fn required_env(name: &str) -> Result<String, OAuth2Error> {
    env::var(name)
        .ok()
        .filter(|value| !value.is_empty())
        .ok_or_else(|| OAuth2Error::InvalidConfiguration(name.to_owned()))
}

fn parse_url(prefix: &str, suffix: &str) -> Result<Url, OAuth2Error> {
    let variable = format!("{prefix}_{suffix}");
    Url::parse(&required_env(&variable)?).map_err(|_| OAuth2Error::InvalidConfiguration(variable))
}

#[cfg(test)]
mod tests {
    use super::{OAuth2Error, OAuth2ProviderConfig};

    #[test]
    fn service_without_client_id_is_not_found() {
        assert!(matches!(
            OAuth2ProviderConfig::from_env("never_configured"),
            Err(OAuth2Error::ProviderNotFound)
        ));
    }
}
