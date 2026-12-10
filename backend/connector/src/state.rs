use std::sync::Arc;

use sqlx::PgPool;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub oauth2: crate::oauth2::OAuth2Service,
    pub auth: crate::auth::Authenticator,
    pub allowed_client_redirects: Arc<Vec<String>>,
}
