use std::{env, process};

pub struct Config {
    pub port: String,
    pub database_url: String,
}

impl Config {
    pub fn from_env() -> Self {
        let port = env::var("PORT").unwrap_or_else(|_| "8080".into());
        let database_url = required_env("DATABASE_URL");
        Self { port, database_url }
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
