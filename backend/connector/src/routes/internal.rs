use axum::{
    Json, Router,
    extract::{
        Path, State,
        rejection::{JsonRejection, PathRejection},
    },
    http::{HeaderMap, HeaderValue, StatusCode, header::CONTENT_TYPE},
    response::{IntoResponse, Response},
    routing::post,
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use uuid::Uuid;

use crate::{auth::JwtError, oauth2::OAuth2Error, state::AppState};

pub fn router() -> Router<AppState> {
    Router::new().route(
        "/internal/connections/{connection_id}/access-token",
        post(access_token),
    )
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AccessTokenInput {
    user_id: Uuid,
    /// The token the provider answered 401 to: it must be replaced.
    rejected_access_token: Option<String>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AccessTokenOutput {
    access_token: String,
    token_type: String,
}

async fn access_token(
    State(state): State<AppState>,
    connection_id: Result<Path<Uuid>, PathRejection>,
    headers: HeaderMap,
    payload: Result<Json<AccessTokenInput>, JsonRejection>,
) -> Response {
    let authorization = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok());
    match state.auth.authorize_worker_credentials(authorization).await {
        Ok(()) => {}
        Err(JwtError::Invalid) => return problem(StatusCode::UNAUTHORIZED, "UNAUTHORIZED"),
        Err(JwtError::Forbidden) => return problem(StatusCode::FORBIDDEN, "FORBIDDEN"),
        Err(JwtError::Unavailable) => {
            return problem(StatusCode::SERVICE_UNAVAILABLE, "AUTH_UNAVAILABLE");
        }
    }

    let Path(connection_id) = match connection_id {
        Ok(path) => path,
        Err(_) => return problem(StatusCode::BAD_REQUEST, "INVALID_ID"),
    };
    let Json(input) = match payload {
        Ok(payload) => payload,
        Err(_) => return problem(StatusCode::UNPROCESSABLE_ENTITY, "VALIDATION_FAILED"),
    };
    match state
        .oauth2
        .access_token_for_worker(
            input.user_id,
            connection_id,
            input.rejected_access_token.as_deref(),
        )
        .await
    {
        Ok(token) => Json(AccessTokenOutput {
            access_token: token.access_token,
            token_type: token.token_type,
        })
        .into_response(),
        Err(OAuth2Error::ConnectionNotFound) => problem(StatusCode::NOT_FOUND, "NOT_FOUND"),
        Err(OAuth2Error::MissingRefreshToken | OAuth2Error::ReauthRequired) => {
            problem(StatusCode::CONFLICT, "REAUTH_REQUIRED")
        }
        Err(OAuth2Error::ProviderRequest | OAuth2Error::InvalidProviderResponse) => {
            problem(StatusCode::BAD_GATEWAY, "PROVIDER_ERROR")
        }
        Err(_) => problem(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR"),
    }
}

fn problem(status: StatusCode, code: &str) -> Response {
    let title = match code {
        "UNAUTHORIZED" => "Unauthorized",
        "FORBIDDEN" => "Insufficient service scope",
        "AUTH_UNAVAILABLE" => "Authentication service unavailable",
        "VALIDATION_FAILED" => "Validation failed",
        "INVALID_ID" => "Invalid connection id",
        "NOT_FOUND" => "Connection not found",
        "REAUTH_REQUIRED" => "Connection must be authorized again",
        "PROVIDER_ERROR" => "Provider request failed",
        _ => "Server error",
    };
    let body: Value = json!({
        "type": format!("/problems/{}", code.to_ascii_lowercase().replace('_', "-")),
        "title": title,
        "status": status.as_u16(),
        "code": code,
    });
    let mut response = (status, Json(body)).into_response();
    response.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/problem+json"),
    );
    response
}
