use std::{process, time::Duration};

use sea_orm::{DatabaseConnection, DbErr, SqlxPostgresConnector};
use sqlx::postgres::PgPoolOptions;

mod entities;
mod repo;

pub use repo::{ConnectionRepo, ConnectionTokens, NewOAuthState, OAuthStateRepo};

pub const CHECK_TIMEOUT: Duration = Duration::from_secs(2);
const MAX_CONNECTIONS: u32 = 5;
/// A refresh keeps its database connection during the provider call. Capping
/// them below the pool size leaves connections for every other request when a
/// provider is slow.
pub const MAX_CONCURRENT_REFRESHES: usize = 3;
const _: () = assert!(MAX_CONCURRENT_REFRESHES < MAX_CONNECTIONS as usize);

/// The single database handle of the service, shared through `AppState`.
pub fn connect_lazy(database_url: &str) -> DatabaseConnection {
    let pool = PgPoolOptions::new()
        .max_connections(MAX_CONNECTIONS)
        .acquire_timeout(CHECK_TIMEOUT)
        .connect_lazy(database_url)
        .unwrap_or_else(|e| {
            eprintln!("invalid DATABASE_URL: {e}");
            process::exit(1);
        });
    SqlxPostgresConnector::from_sqlx_postgres_pool(pool)
}

pub async fn migrate(db: &DatabaseConnection) -> Result<(), sqlx::migrate::MigrateError> {
    sqlx::migrate!("./migrations")
        .run(db.get_postgres_connection_pool())
        .await
}

pub async fn ping(db: &DatabaseConnection) -> Result<(), DbErr> {
    db.ping().await
}
