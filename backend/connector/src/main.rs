use std::{env, process, time::Duration};

use axum::{Json, Router, extract::State, http::StatusCode, routing::get};
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgPoolOptions};
use tokio::{net::TcpListener, signal};
use tower_http::{timeout::TimeoutLayer, trace::TraceLayer};

const CHECK_TIMEOUT: Duration = Duration::from_secs(2);

#[derive(Clone)]
struct AppState {
    pool: PgPool,
}

async fn live() -> Json<Value> {
    Json(json!({ "status": "ok" }))
}

async fn ready(State(state): State<AppState>) -> (StatusCode, Json<Value>) {
    let result =
        tokio::time::timeout(CHECK_TIMEOUT, sqlx::query("SELECT 1").execute(&state.pool)).await;
    let check = match result {
        Ok(Ok(_)) => "ok".to_string(),
        Ok(Err(e)) => format!("error: {}", short(&e.to_string())),
        Err(_) => "error: timeout".to_string(),
    };
    if check == "ok" {
        (
            StatusCode::OK,
            Json(json!({ "status": "ok", "checks": { "postgres": check } })),
        )
    } else {
        (
            StatusCode::SERVICE_UNAVAILABLE,
            Json(json!({ "status": "error", "checks": { "postgres": check } })),
        )
    }
}

fn short(s: &str) -> String {
    s.chars().take(120).collect()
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

    let port = env::var("PORT").unwrap_or_else(|_| "8080".into());
    let database_url = required_env("DATABASE_URL");

    let pool = PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(CHECK_TIMEOUT)
        .connect_lazy(&database_url)
        .unwrap_or_else(|e| {
            eprintln!("invalid DATABASE_URL: {e}");
            process::exit(1);
        });

    let app = Router::new()
        .route("/health/live", get(live))
        .route("/health/ready", get(ready))
        .with_state(AppState { pool })
        .layer(TraceLayer::new_for_http())
        .layer(TimeoutLayer::with_status_code(
            StatusCode::REQUEST_TIMEOUT,
            Duration::from_secs(10),
        ));

    let addr = format!("0.0.0.0:{port}");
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
