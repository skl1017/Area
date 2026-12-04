use std::{process, time::Duration};

use sqlx::{PgPool, postgres::PgPoolOptions};

pub const CHECK_TIMEOUT: Duration = Duration::from_secs(2);

pub fn connect_lazy(database_url: &str) -> PgPool {
    PgPoolOptions::new()
        .max_connections(5)
        .acquire_timeout(CHECK_TIMEOUT)
        .connect_lazy(database_url)
        .unwrap_or_else(|e| {
            eprintln!("invalid DATABASE_URL: {e}");
            process::exit(1);
        })
}

pub async fn migrate(pool: &PgPool) -> Result<(), sqlx::migrate::MigrateError> {
    sqlx::migrate!("./migrations").run(pool).await
}
