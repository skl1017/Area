use axum::{
    Json, Router,
    extract::{
        Path, Query, State,
        rejection::{JsonRejection, PathRejection},
    },
    http::{
        HeaderMap, HeaderValue, StatusCode,
        header::{CONTENT_TYPE, COOKIE, SET_COOKIE},
    },
    response::{IntoResponse, Redirect, Response},
    routing::{delete, get, post},
};
use serde::{Deserialize, Serialize};
use serde_json::{Value, json};
use url::Url;
use uuid::Uuid;

use crate::{
    auth::JwtError,
    db::ConnectionRepo,
    oauth2::{OAuth2Error, OAuth2ProviderConfig},
    state::AppState,
};

const NONCE_COOKIE_PATH: &str = "/api/v1/connections";
const NONCE_COOKIE_MAX_AGE_SECS: u32 = 600;

pub fn router() -> Router<AppState> {
    Router::new()
        .route("/api/v1/connections", get(list))
        .route("/api/v1/connections/{connection_id}", delete(remove))
        .route("/api/v1/connections/{service}/authorize", post(authorize))
        .route("/api/v1/connections/{service}/callback", get(callback))
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct ConnectionList {
    items: Vec<Connection>,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct Connection {
    id: uuid::Uuid,
    service: String,
    account_label: String,
    scopes: Vec<String>,
    status: String,
    created_at: String,
    updated_at: String,
}

async fn list(State(state): State<AppState>, headers: HeaderMap) -> Response {
    let authorization = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok());
    let user_id = match state.auth.user_id(authorization).await {
        Ok(user_id) => user_id,
        Err(JwtError::Invalid) => return problem(StatusCode::UNAUTHORIZED, "UNAUTHORIZED"),
        Err(JwtError::Forbidden) => return problem(StatusCode::FORBIDDEN, "FORBIDDEN"),
        Err(JwtError::Unavailable) => {
            return problem(StatusCode::SERVICE_UNAVAILABLE, "AUTH_UNAVAILABLE");
        }
    };
    let rows = match ConnectionRepo::new(&state.db).list_for_user(user_id).await {
        Ok(rows) => rows,
        Err(_) => return problem(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR"),
    };
    let items = rows
        .into_iter()
        .map(|row| Connection {
            id: row.id,
            service: row.service_id.clone(),
            account_label: display_account_label(&row.service_id, &row.account_label),
            scopes: row.scopes,
            status: row.status,
            created_at: rfc3339(&row.created_at),
            updated_at: rfc3339(&row.updated_at),
        })
        .collect();
    Json(ConnectionList { items }).into_response()
}

async fn remove(
    State(state): State<AppState>,
    connection_id: Result<Path<Uuid>, PathRejection>,
    headers: HeaderMap,
) -> Response {
    let authorization = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok());
    let user_id = match state.auth.user_id(authorization).await {
        Ok(user_id) => user_id,
        Err(JwtError::Invalid) => return problem(StatusCode::UNAUTHORIZED, "UNAUTHORIZED"),
        Err(JwtError::Forbidden) => return problem(StatusCode::FORBIDDEN, "FORBIDDEN"),
        Err(JwtError::Unavailable) => {
            return problem(StatusCode::SERVICE_UNAVAILABLE, "AUTH_UNAVAILABLE");
        }
    };
    let Path(connection_id) = match connection_id {
        Ok(path) => path,
        Err(_) => return problem(StatusCode::NOT_FOUND, "NOT_FOUND"),
    };
    match ConnectionRepo::new(&state.db)
        .delete_for_user(connection_id, user_id)
        .await
    {
        Ok(true) => StatusCode::NO_CONTENT.into_response(),
        Ok(false) => problem(StatusCode::NOT_FOUND, "NOT_FOUND"),
        Err(_) => problem(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR"),
    }
}

fn display_account_label(service_id: &str, account_label: &str) -> String {
    if account_label.is_empty() {
        service_id.to_owned()
    } else {
        account_label.to_owned()
    }
}

fn rfc3339(ts: &chrono::DateTime<chrono::FixedOffset>) -> String {
    ts.to_rfc3339_opts(chrono::SecondsFormat::Millis, true)
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
struct AuthorizeInput {
    redirect_uri: String,
}

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
struct AuthorizeOutput {
    authorization_url: String,
}

#[derive(Deserialize)]
struct CallbackQuery {
    state: Option<String>,
    code: Option<String>,
    error: Option<String>,
}

async fn authorize(
    State(state): State<AppState>,
    Path(service): Path<String>,
    headers: HeaderMap,
    payload: Result<Json<AuthorizeInput>, JsonRejection>,
) -> Response {
    let authorization = headers
        .get(axum::http::header::AUTHORIZATION)
        .and_then(|value| value.to_str().ok());
    let user_id = match state.auth.user_id(authorization).await {
        Ok(user_id) => user_id,
        Err(JwtError::Invalid) => return problem(StatusCode::UNAUTHORIZED, "UNAUTHORIZED"),
        Err(JwtError::Forbidden) => return problem(StatusCode::FORBIDDEN, "FORBIDDEN"),
        Err(JwtError::Unavailable) => {
            return problem(StatusCode::SERVICE_UNAVAILABLE, "AUTH_UNAVAILABLE");
        }
    };
    let Json(input) = match payload {
        Ok(payload) => payload,
        Err(_) => return problem(StatusCode::UNPROCESSABLE_ENTITY, "VALIDATION_FAILED"),
    };
    if !state
        .allowed_client_redirects
        .iter()
        .any(|allowed| allowed == &input.redirect_uri)
    {
        return problem(StatusCode::UNPROCESSABLE_ENTITY, "REDIRECT_URI_NOT_ALLOWED");
    }
    let provider = match OAuth2ProviderConfig::from_env(&service) {
        Ok(provider) => provider,
        Err(OAuth2Error::ProviderNotFound) => {
            return problem(StatusCode::NOT_FOUND, "SERVICE_NOT_FOUND");
        }
        Err(_) => return problem(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR"),
    };
    // A browser flow is bound to the browser that started it. Native clients
    // (custom scheme redirect) have no shared cookie jar with the system
    // browser, so they cannot be bound this way.
    let bind_browser =
        input.redirect_uri.starts_with("https://") || input.redirect_uri.starts_with("http://");
    match state
        .oauth2
        .authorization_url(user_id, &provider, &input.redirect_uri, bind_browser)
        .await
    {
        Ok(start) => {
            let mut response = Json(AuthorizeOutput {
                authorization_url: start.url,
            })
            .into_response();
            if let Some(nonce) = start.browser_nonce {
                let cookie = format!(
                    "{}={nonce}; Max-Age={NONCE_COOKIE_MAX_AGE_SECS}; Path={NONCE_COOKIE_PATH}; HttpOnly; Secure; SameSite=Lax",
                    nonce_cookie_name(&service)
                );
                if let Ok(value) = HeaderValue::from_str(&cookie) {
                    response.headers_mut().append(SET_COOKIE, value);
                }
            }
            response
        }
        Err(_) => problem(StatusCode::INTERNAL_SERVER_ERROR, "SERVER_ERROR"),
    }
}

async fn callback(
    State(state): State<AppState>,
    Path(service): Path<String>,
    headers: HeaderMap,
    Query(query): Query<CallbackQuery>,
) -> Response {
    let Some(state_token) = query.state.as_deref() else {
        return problem(StatusCode::BAD_REQUEST, "INVALID_STATE");
    };
    let client_redirect_uri = match state
        .oauth2
        .pending_redirect_uri(&service, state_token)
        .await
    {
        Ok(uri) => uri,
        Err(_) => return problem(StatusCode::BAD_REQUEST, "INVALID_STATE"),
    };

    if let Some(provider_error) = query.error.as_deref() {
        if state
            .oauth2
            .consume_state(&service, state_token)
            .await
            .is_err()
        {
            return problem(StatusCode::BAD_REQUEST, "INVALID_STATE");
        }
        return redirect_with_error(&client_redirect_uri, callback_error(provider_error));
    }

    let Some(code) = query.code.as_deref() else {
        if state
            .oauth2
            .consume_state(&service, state_token)
            .await
            .is_err()
        {
            return problem(StatusCode::BAD_REQUEST, "INVALID_STATE");
        }
        return redirect_with_error(&client_redirect_uri, "server_error");
    };

    let provider = match OAuth2ProviderConfig::from_env(&service) {
        Ok(provider) => provider,
        Err(_) => {
            let _ = state.oauth2.consume_state(&service, state_token).await;
            return redirect_with_error(&client_redirect_uri, "server_error");
        }
    };
    match state
        .oauth2
        .exchange_code(
            &provider,
            state_token,
            code,
            read_cookie(&headers, &nonce_cookie_name(&service)).as_deref(),
        )
        .await
    {
        Ok(result) => redirect_with_connection(&result.client_redirect_uri, result.connection_id),
        Err(OAuth2Error::InvalidState) => problem(StatusCode::BAD_REQUEST, "INVALID_STATE"),
        Err(_) => redirect_with_error(&client_redirect_uri, "server_error"),
    }
}

fn nonce_cookie_name(service: &str) -> String {
    format!("area_oauth_{service}")
}

fn read_cookie(headers: &HeaderMap, name: &str) -> Option<String> {
    headers
        .get_all(COOKIE)
        .iter()
        .filter_map(|value| value.to_str().ok())
        .flat_map(|value| value.split(';'))
        .filter_map(|pair| pair.trim().split_once('='))
        .find(|(key, _)| *key == name)
        .map(|(_, value)| value.to_owned())
}

fn callback_error(provider_error: &str) -> &'static str {
    match provider_error {
        "access_denied" => "access_denied",
        "invalid_scope" | "missing_scopes" => "missing_scopes",
        _ => "server_error",
    }
}

fn redirect_with_connection(client_redirect_uri: &str, connection_id: uuid::Uuid) -> Response {
    let Ok(mut url) = Url::parse(client_redirect_uri) else {
        return problem(StatusCode::BAD_REQUEST, "INVALID_STATE");
    };
    url.query_pairs_mut()
        .append_pair("status", "connected")
        .append_pair("connectionId", &connection_id.to_string());
    Redirect::to(url.as_str()).into_response()
}

fn redirect_with_error(client_redirect_uri: &str, error: &str) -> Response {
    let Ok(mut url) = Url::parse(client_redirect_uri) else {
        return problem(StatusCode::BAD_REQUEST, "INVALID_STATE");
    };
    url.query_pairs_mut()
        .append_pair("status", "error")
        .append_pair("error", error);
    Redirect::to(url.as_str()).into_response()
}

fn problem(status: StatusCode, code: &str) -> Response {
    let title = match code {
        "UNAUTHORIZED" => "Unauthorized",
        "FORBIDDEN" => "Forbidden",
        "AUTH_UNAVAILABLE" => "Authentication service unavailable",
        "NOT_FOUND" => "Connection not found",
        "SERVICE_NOT_FOUND" => "Service not found",
        "REDIRECT_URI_NOT_ALLOWED" => "Redirect URI not allowed",
        "VALIDATION_FAILED" => "Validation failed",
        "INVALID_STATE" => "Invalid OAuth2 state",
        _ => "Server error",
    };
    let problem: Value = json!({
        "type": format!("/problems/{}", code.to_ascii_lowercase().replace('_', "-")),
        "title": title,
        "status": status.as_u16(),
        "code": code,
    });
    let mut response = (status, Json(problem)).into_response();
    response.headers_mut().insert(
        CONTENT_TYPE,
        HeaderValue::from_static("application/problem+json"),
    );
    response
}

#[cfg(test)]
mod tests {
    use axum::http::{HeaderMap, HeaderValue, header::COOKIE};

    use super::read_cookie;

    #[test]
    fn account_label_falls_back_to_service_id() {
        assert_eq!(super::display_account_label("github", ""), "github");
        assert_eq!(super::display_account_label("github", "octocat"), "octocat");
    }

    #[test]
    fn reads_the_named_cookie_among_others() {
        let mut headers = HeaderMap::new();
        headers.insert(
            COOKIE,
            HeaderValue::from_static("a=1; area_oauth_github=nonce; b=2"),
        );
        assert_eq!(
            read_cookie(&headers, "area_oauth_github").as_deref(),
            Some("nonce")
        );
        assert_eq!(read_cookie(&headers, "missing"), None);
    }
}
