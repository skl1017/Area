use std::sync::Arc;

use sea_orm::DatabaseConnection;

#[derive(Clone)]
pub struct AppState {
    pub db: DatabaseConnection,
    pub oauth2: crate::oauth2::OAuth2Service,
    pub auth: crate::auth::Authenticator,
    pub allowed_client_redirects: Arc<Vec<String>>,
}
