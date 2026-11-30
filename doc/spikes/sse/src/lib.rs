//! Code partagé entre `api`, `worker` et `loadgen`.
//!
//! Tables (cf. `schema.sql`) : `runs` (la file), `run_events` (journal des
//! événements), `workers` (mesure du démarrage).
//!
//! Canaux `LISTEN/NOTIFY` :
//! - `runs_queued` : réveille les workers quand un run est créé ou remis en file.
//! - `run_events`  : pousse chaque événement vers les API, qui le diffusent en SSE.

use std::{str::FromStr, time::Duration};

use serde::{Deserialize, Serialize};
use serde_json::Value;
use sqlx::{PgExecutor, PgPool, postgres::PgPoolOptions};
use uuid::Uuid;

pub const CH_RUNS_QUEUED: &str = "runs_queued";
pub const CH_RUN_EVENTS: &str = "run_events";

/// Événement d'un run, tel que stocké, notifié et envoyé en SSE.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunEvent {
    pub id: i64,
    pub run_id: Uuid,
    pub kind: String,
    pub data: Value,
}

pub fn is_terminal(kind: &str) -> bool {
    matches!(kind, "succeeded" | "failed")
}

/// Variable d'env parsée, ou `default` si absente / invalide.
pub fn env_or<T: FromStr>(key: &str, default: T) -> T {
    std::env::var(key).ok().and_then(|v| v.parse().ok()).unwrap_or(default)
}

pub fn init_tracing() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,sqlx=warn".into()),
        )
        .init();
}

/// Connexion (avec retry : en conteneur, la DB peut ne pas être encore prête)
/// puis migration.
pub async fn connect(max_connections: u32) -> anyhow::Result<PgPool> {
    let url = std::env::var("DATABASE_URL")?;
    let mut attempt = 0;
    let pool = loop {
        match PgPoolOptions::new()
            .max_connections(max_connections)
            .acquire_timeout(Duration::from_secs(5))
            .connect(&url)
            .await
        {
            Ok(pool) => break pool,
            Err(e) if attempt < 30 => {
                attempt += 1;
                tracing::warn!(attempt, error = %e, "db not ready, retrying");
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
            Err(e) => return Err(e.into()),
        }
    };
    migrate(&pool).await?;
    Ok(pool)
}

/// Migration idempotente, sérialisée par un advisory lock : N workers + l'API
/// peuvent démarrer en même temps sans se marcher dessus.
async fn migrate(pool: &PgPool) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(4242)").execute(&mut *tx).await?;
    sqlx::raw_sql(include_str!("schema.sql")).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Insère un événement et le notifie dans la même requête (donc la même
/// transaction) : la notification n'est délivrée qu'au commit, jamais avant que
/// l'événement soit lisible pour un replay.
pub async fn emit<'e>(ex: impl PgExecutor<'e>, run_id: Uuid, kind: &str, data: Value) -> anyhow::Result<()> {
    sqlx::query(
        r#"
        WITH e AS (
            INSERT INTO run_events (run_id, kind, data) VALUES ($1, $2, $3)
            RETURNING id, run_id, kind, data
        )
        SELECT pg_notify($4, json_build_object('id', id, 'run_id', run_id, 'kind', kind, 'data', data)::text)
        FROM e
        "#,
    )
    .bind(run_id)
    .bind(kind)
    .bind(data)
    .bind(CH_RUN_EVENTS)
    .execute(ex)
    .await?;
    Ok(())
}

/// Passe un run dans un état terminal et émet l'événement correspondant, atomiquement.
pub async fn finish(pool: &PgPool, run_id: Uuid, status: &str, data: Value) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    sqlx::query("UPDATE runs SET status = $2, finished_at = clock_timestamp() WHERE id = $1")
        .bind(run_id)
        .bind(status)
        .execute(&mut *tx)
        .await?;
    emit(&mut *tx, run_id, status, data).await?;
    tx.commit().await?;
    Ok(())
}

/// Réveille les workers en attente.
pub async fn notify_queued<'e>(ex: impl PgExecutor<'e>) -> anyhow::Result<()> {
    sqlx::query("SELECT pg_notify($1, '')").bind(CH_RUNS_QUEUED).execute(ex).await?;
    Ok(())
}
