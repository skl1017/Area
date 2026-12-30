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
    pub scope_separator: String,
    pub authorization_params: Vec<(String, String)>,
    pub pkce_enabled: bool,
    pub client_auth_method: ClientAuthMethod,
}

const RESERVED_AUTHORIZATION_PARAMS: [&str; 7] = [
    "response_type",
    "client_id",
    "redirect_uri",
    "state",
    "scope",
    "code_challenge",
    "code_challenge_method",
];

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
        let authorization_url = parse_url(&prefix, "AUTHORIZATION_URL")?;
        let token_url = parse_url(&prefix, "TOKEN_URL")?;
        let redirect_uri = parse_url(&prefix, "REDIRECT_URI")?;
        let client_id = env::var(format!("{prefix}_CLIENT_ID"))
            .ok()
            .filter(|value| !value.is_empty())
            .ok_or(OAuth2Error::ProviderNotFound)?;
        let client_secret = env::var(format!("{prefix}_CLIENT_SECRET"))
            .ok()
            .filter(|value| !value.is_empty());
        let scopes = env::var(format!("{prefix}_SCOPES"))
            .unwrap_or_default()
            .split_whitespace()
            .map(str::to_owned)
            .collect();
        let scope_separator = env::var(format!("{prefix}_SCOPE_SEPARATOR"))
            .ok()
            .filter(|value| !value.is_empty())
            .unwrap_or_else(|| " ".into());
        let authorization_params = parse_authorization_params(
            &env::var(format!("{prefix}_AUTHORIZATION_PARAMS")).unwrap_or_default(),
        )
        .ok_or_else(|| {
            OAuth2Error::InvalidConfiguration(format!("{prefix}_AUTHORIZATION_PARAMS"))
        })?;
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
            scope_separator,
            authorization_params,
            pkce_enabled,
            client_auth_method,
        })
    }
}

fn parse_authorization_params(raw: &str) -> Option<Vec<(String, String)>> {
    let params: Vec<(String, String)> = url::form_urlencoded::parse(raw.as_bytes())
        .map(|(key, value)| (key.into_owned(), value.into_owned()))
        .collect();
    params
        .iter()
        .all(|(key, _)| !key.is_empty() && !RESERVED_AUTHORIZATION_PARAMS.contains(&key.as_str()))
        .then_some(params)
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
    use super::parse_authorization_params;

    #[test]
    fn authorization_params_reject_reserved_keys() {
        assert_eq!(
            parse_authorization_params("access_type=offline&prompt=consent").unwrap(),
            [
                ("access_type".to_owned(), "offline".to_owned()),
                ("prompt".to_owned(), "consent".to_owned())
            ]
        );
        assert!(parse_authorization_params("").unwrap().is_empty());
        assert!(parse_authorization_params("prompt=consent&state=x").is_none());
        assert!(parse_authorization_params("=x").is_none());
    }
}
