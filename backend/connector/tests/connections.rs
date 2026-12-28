mod common;

use axum::http::StatusCode;
use connector::auth::Authenticator;
use uuid::Uuid;

use common::{app, connection_exists, insert_connection, send, test_db, unused_db};

#[tokio::test]
async fn list_without_token_is_unauthorized() {
    let (status, content_type, body) = send(
        app(unused_db(), Authenticator::jwt_required()),
        "GET",
        "/api/v1/connections",
        None,
    )
    .await;

    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(content_type.as_deref(), Some("application/problem+json"));
    let problem: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(problem["code"], "UNAUTHORIZED");
    assert_eq!(problem["status"], 401);
}

#[tokio::test]
async fn list_returns_the_users_connections() {
    let db = test_db().await;
    let connection_id = Uuid::new_v4();
    insert_connection(&db, connection_id, Uuid::from_u128(1)).await;

    let (status, _, body) = send(
        app(db, Authenticator::development_user()),
        "GET",
        "/api/v1/connections",
        Some("Bearer ignored"),
    )
    .await;

    assert_eq!(status, StatusCode::OK);
    let payload: serde_json::Value = serde_json::from_slice(&body).unwrap();
    let ids: Vec<&str> = payload["items"]
        .as_array()
        .expect("items")
        .iter()
        .filter_map(|item| item["id"].as_str())
        .collect();
    assert!(ids.contains(&connection_id.to_string().as_str()));
}

#[tokio::test]
async fn delete_without_token_is_unauthorized() {
    let (status, content_type, body) = send(
        app(unused_db(), Authenticator::jwt_required()),
        "DELETE",
        &format!("/api/v1/connections/{}", Uuid::nil()),
        None,
    )
    .await;

    assert_eq!(status, StatusCode::UNAUTHORIZED);
    assert_eq!(content_type.as_deref(), Some("application/problem+json"));
    let problem: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(problem["code"], "UNAUTHORIZED");
    assert_eq!(problem["status"], 401);
}

#[tokio::test]
async fn delete_malformed_connection_id_is_not_found() {
    let (status, content_type, body) = send(
        app(unused_db(), Authenticator::development_user()),
        "DELETE",
        "/api/v1/connections/not-a-uuid",
        Some("Bearer ignored"),
    )
    .await;

    assert_eq!(status, StatusCode::NOT_FOUND);
    assert_eq!(content_type.as_deref(), Some("application/problem+json"));
    let problem: serde_json::Value = serde_json::from_slice(&body).unwrap();
    assert_eq!(problem["code"], "NOT_FOUND");
    assert_eq!(problem["status"], 404);
}

#[tokio::test]
async fn delete_own_connection_returns_no_content() {
    let db = test_db().await;
    let connection_id = Uuid::new_v4();
    insert_connection(&db, connection_id, Uuid::from_u128(1)).await;

    let (status, _, body) = send(
        app(db.clone(), Authenticator::development_user()),
        "DELETE",
        &format!("/api/v1/connections/{connection_id}"),
        Some("Bearer ignored"),
    )
    .await;

    assert_eq!(status, StatusCode::NO_CONTENT);
    assert!(body.is_empty());
    assert!(!connection_exists(&db, connection_id).await);
}
