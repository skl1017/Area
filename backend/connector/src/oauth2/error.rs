#[derive(Debug, thiserror::Error)]
pub enum OAuth2Error {
    #[error("invalid or missing environment variable: {0}")]
    InvalidConfiguration(String),
    #[error("OAuth2 provider is not configured")]
    ProviderNotFound,
    #[error("OAuth2 state is invalid, expired, or already used")]
    InvalidState,
    #[error("OAuth2 provider does not match the authorization request")]
    ProviderMismatch,
    #[error("OAuth2 authorization code is missing")]
    MissingCode,
    #[error("connection has no refresh token")]
    MissingRefreshToken,
    #[error("the provider grant is revoked, the connection must be authorized again")]
    ReauthRequired,
    #[error("connection was not found for this user")]
    ConnectionNotFound,
    #[error("OAuth2 provider request failed")]
    ProviderRequest,
    #[error("stored token data is invalid")]
    InvalidStoredData,
    #[error("cryptographic operation failed")]
    Encryption,
    #[error("OAuth2 provider returned an invalid response")]
    InvalidProviderResponse,
    #[error("the user did not grant every requested scope")]
    MissingScopes,
    #[error("background OAuth2 task failed")]
    Task,
    #[error(transparent)]
    Database(#[from] sea_orm::DbErr),
}
