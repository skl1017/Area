//! The only place where queries are written: one file per repository, built on
//! the SeaORM entities. Services and routes call these and never query
//! directly. A repository only borrows the shared `DatabaseConnection`.

mod connection_repo;
mod oauth_state_repo;

pub use connection_repo::{ConnectionRepo, ConnectionTokens};
pub use oauth_state_repo::{NewOAuthState, OAuthStateRepo};
