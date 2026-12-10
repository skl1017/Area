mod auth;
mod config;
mod db;
pub mod oauth2;
mod routes;
mod state;

use std::{process, sync::Arc, time::Duration};

use axum::{Router, http::StatusCode};
use tokio::{net::TcpListener, signal};
use tower_http::{timeout::TimeoutLayer, trace::TraceLayer};

use crate::{config::Config, state::AppState};

async fn shutdown_signal() {
    let ctrl_c = async {
        let _ = signal::ctrl_c().await;
    };
    let term = async {
        if let Ok(mut s) = signal::unix::signal(signal::unix::SignalKind::terminate()) {
            s.recv().await;
        }
    };
    tokio::select! {
        _ = ctrl_c => {},
        _ = term => {},
    }
    tracing::info!("shutdown signal received");
}

#[tokio::main]
async fn main() {
    tracing_subscriber::fmt().json().init();

    let config = Config::from_env();
    let pool = db::connect_lazy(&config.database_url);
    if let Err(e) = db::migrate(&pool).await {
        eprintln!("cannot run database migrations: {e}");
        process::exit(1);
    }
    let oauth2 = oauth2::OAuth2Service::from_env(pool.clone()).unwrap_or_else(|e| {
        eprintln!("cannot initialize OAuth2 service: {e}");
        process::exit(1);
    });
    let auth = auth::Authenticator::from_env().unwrap_or_else(|e| {
        eprintln!("cannot initialize connector authentication: {e}");
        process::exit(1);
    });

    let app = Router::new()
        .merge(routes::health::router())
        .merge(routes::connections::router())
        .merge(routes::internal::router())
        .with_state(AppState {
            pool,
            oauth2,
            auth,
            allowed_client_redirects: Arc::new(config.allowed_client_redirects),
        })
        .layer(TraceLayer::new_for_http())
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            Duration::from_secs(10),
        ));

    let addr = format!("0.0.0.0:{}", config.port);
    let listener = TcpListener::bind(&addr).await.unwrap_or_else(|e| {
        eprintln!("cannot bind {addr}: {e}");
        process::exit(1);
    });
    tracing::info!(service = "connector", %addr, "listening");

    if let Err(e) = axum::serve(listener, app)
        .with_graceful_shutdown(shutdown_signal())
        .await
    {
        tracing::error!(error = %e, "server error");
        process::exit(1);
    }
}
