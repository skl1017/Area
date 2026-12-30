use std::sync::Arc;

use axum::{
    Router,
    body::{Body, to_bytes},
    http::{
        Request, StatusCode,
        header::{AUTHORIZATION, CONTENT_TYPE},
    },
};
use connector::{
    auth::Authenticator, db, oauth2::OAuth2Service, routes::connections, state::AppState,
};
use sea_orm::DatabaseConnection;
use tower::ServiceExt;
use uuid::Uuid;

pub fn app(db: DatabaseConnection, auth: Authenticator) -> Router {
    Router::new()
        .merge(connections::router())
        .with_state(AppState {
            db: db.clone(),
            oauth2: OAuth2Service::for_tests(db),
            auth,
            allowed_client_redirects: Arc::new(Vec::new()),
        })
}

pub fn unused_db() -> DatabaseConnection {
    db::connect_lazy("postgres://unused:unused@127.0.0.1:1/unused")
}

pub async fn test_db() -> DatabaseConnection {
    let url = std::env::var("CONNECTOR_TEST_DATABASE_URL")
        .expect("CONNECTOR_TEST_DATABASE_URL must be set");
    let db = db::connect_lazy(&url);
    db::migrate(&db).await.expect("connector test migrations");
    db
}

pub async fn insert_connection(db: &DatabaseConnection, connection_id: Uuid, user_id: Uuid) {
    sqlx::query(
        "INSERT INTO oauth_connections (
            id, user_id, service_id, encrypted_tokens, token_nonce,
            wrapped_data_key, data_key_nonce, scopes, account_label
        ) VALUES ($1, $2, $3, $4, $4, $4, $4, '{}', 'octocat')",
    )
    .bind(connection_id)
    .bind(user_id)
    .bind(format!("test_{}", connection_id.simple()))
    .bind(vec![0_u8; 1])
    .execute(db.get_postgres_connection_pool())
    .await
    .expect("insert test connection");
}

pub async fn connection_exists(db: &DatabaseConnection, connection_id: Uuid) -> bool {
    sqlx::query_scalar::<_, bool>("SELECT EXISTS(SELECT 1 FROM oauth_connections WHERE id = $1)")
        .bind(connection_id)
        .fetch_one(db.get_postgres_connection_pool())
        .await
        .expect("lookup test connection")
}

pub async fn send(
    app: Router,
    method: &str,
    uri: &str,
    authorization: Option<&str>,
) -> (StatusCode, Option<String>, Vec<u8>) {
    let mut request = Request::builder().method(method).uri(uri);
    if let Some(authorization) = authorization {
        request = request.header(AUTHORIZATION, authorization);
    }
    let response = app
        .oneshot(request.body(Body::empty()).unwrap())
        .await
        .unwrap();
    let status = response.status();
    let content_type = response
        .headers()
        .get(CONTENT_TYPE)
        .and_then(|value| value.to_str().ok())
        .map(str::to_owned);
    let body = to_bytes(response.into_body(), 4096).await.unwrap();
    (status, content_type, body.to_vec())
}
