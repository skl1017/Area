use axum::{Json, Router, extract::State, http::StatusCode, routing::get};
use serde_json::{Value, json};

use crate::{db::CHECK_TIMEOUT, state::AppState};

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/health/live", get(live))
        .route("/health/ready", get(ready))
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
