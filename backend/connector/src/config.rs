use std::{env, process};

use url::Url;

/// Local defaults: the Vite dev server, the whole stack behind the gateway, and
/// the mobile app.
const DEFAULT_CLIENT_REDIRECTS: &str = "http://localhost:8081/connections/callback,\
     http://localhost/connections/callback,\
     area://connections/callback";

pub struct Config {
    pub port: String,
    pub database_url: String,
    /// Client URLs the OAuth callback may redirect back to.
    pub allowed_client_redirects: Vec<String>,
}

impl Config {
    pub fn from_env() -> Self {
        let port = env::var("PORT").unwrap_or_else(|_| "8080".into());
        let database_url = required_env("DATABASE_URL");
        Self {
            port,
            database_url,
            allowed_client_redirects: allowed_client_redirects(),
        }
    }
}

fn required_env(name: &str) -> String {
    match env::var(name) {
        Ok(v) if !v.is_empty() => v,
        _ => {
            eprintln!("missing required environment variable: {name}");
            process::exit(1);
        }
    }
}

fn allowed_client_redirects() -> Vec<String> {
    let raw = env::var("CONNECTOR_ALLOWED_CLIENT_REDIRECTS")
        .ok()
        .filter(|value| !value.trim().is_empty())
        .unwrap_or_else(|| DEFAULT_CLIENT_REDIRECTS.to_owned());
    let redirects: Vec<String> = raw
        .split(',')
        .map(str::trim)
        .filter(|value| !value.is_empty())
        .map(str::to_owned)
        .collect();
    if let Some(invalid) = redirects.iter().find(|value| Url::parse(value).is_err()) {
        eprintln!("invalid URL in CONNECTOR_ALLOWED_CLIENT_REDIRECTS: {invalid}");
        process::exit(1);
    }
    redirects
}
