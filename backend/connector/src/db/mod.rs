use std::{process, time::Duration};

use sea_orm::{DatabaseConnection, DbErr, SqlxPostgresConnector};
use sqlx::postgres::PgPoolOptions;

mod entities;
mod repo;

pub(crate) use repo::{ConnectionRepo, ConnectionTokens, NewOAuthState, OAuthStateRepo};

pub(crate) const CHECK_TIMEOUT: Duration = Duration::from_secs(2);

/// The single database handle of the service, shared through `AppState`.
pub fn connect_lazy(database_url: &str) -> DatabaseConnection {
    let pool = PgPoolOptions::new()
        .max_connections(5)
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

pub(crate) async fn ping(db: &DatabaseConnection) -> Result<(), DbErr> {
    db.ping().await
}
