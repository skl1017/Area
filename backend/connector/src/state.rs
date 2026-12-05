use sqlx::PgPool;

#[derive(Clone)]
pub struct AppState {
    pub pool: PgPool,
    pub oauth2: crate::oauth2::OAuth2Service,
    pub auth: crate::auth::Authenticator,
}
