//! Code partagé entre `api`, `worker` et `loadgen`.
//!
//! Modèle :
//! - `runs`        : la file de jobs (claim via `FOR UPDATE SKIP LOCKED`).
//! - `run_events`  : journal append-only des événements d'un run (source de vérité
//!                   pour le replay SSE / `Last-Event-ID`).
//! - `workers`     : chaque worker s'y enregistre une fois prêt (mesure du démarrage).
//!
//! Canaux `LISTEN/NOTIFY` :
//! - `runs_queued` : réveille les workers quand un run est créé (évite le polling serré).
//! - `run_events`  : pousse chaque événement vers les API, qui le diffusent en SSE.

use std::time::Duration;

use serde::{Deserialize, Serialize};
use sqlx::{PgExecutor, PgPool, postgres::PgPoolOptions};
use uuid::Uuid;

pub const CH_RUNS_QUEUED: &str = "runs_queued";
pub const CH_RUN_EVENTS: &str = "run_events";

const SCHEMA: &str = r#"
CREATE TABLE IF NOT EXISTS runs (
    id          UUID PRIMARY KEY,
    status      TEXT NOT NULL DEFAULT 'queued',  -- queued | running | succeeded | failed
    steps       INT  NOT NULL,
    step_ms     INT  NOT NULL,
    worker      TEXT,
    attempts    INT  NOT NULL DEFAULT 0,
    heartbeat_at TIMESTAMPTZ,                    -- bail : renouvelé tant que le worker vit
    created_at  TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    started_at  TIMESTAMPTZ,
    finished_at TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS runs_queued_idx ON runs (created_at) WHERE status = 'queued';

CREATE TABLE IF NOT EXISTS run_events (
    id         BIGSERIAL PRIMARY KEY,
    run_id     UUID  NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    kind       TEXT  NOT NULL,
    data       JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS run_events_run_idx ON run_events (run_id, id);

CREATE TABLE IF NOT EXISTS workers (
    id       TEXT PRIMARY KEY,
    boot_ms  INT  NOT NULL,
    ready_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
"#;

/// Événement d'un run, tel que stocké, notifié et envoyé en SSE.
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct RunEvent {
    pub id: i64,
    pub run_id: Uuid,
    pub kind: String,
    pub data: serde_json::Value,
}

pub fn is_terminal(kind: &str) -> bool {
    matches!(kind, "succeeded" | "failed")
}

pub fn init_tracing() {
    tracing_subscriber::fmt()
        .with_env_filter(
            tracing_subscriber::EnvFilter::try_from_default_env()
                .unwrap_or_else(|_| "info,sqlx=warn".into()),
        )
        .init();
}

/// Connexion avec retry : en conteneur, la DB peut ne pas être encore prête.
pub async fn connect(url: &str, max_connections: u32) -> anyhow::Result<PgPool> {
    let mut attempt = 0;
    loop {
        match PgPoolOptions::new()
            .max_connections(max_connections)
            .acquire_timeout(Duration::from_secs(5))
            .connect(url)
            .await
        {
            Ok(pool) => return Ok(pool),
            Err(e) if attempt < 30 => {
                attempt += 1;
                tracing::warn!(attempt, error = %e, "db not ready, retrying");
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
            Err(e) => return Err(e.into()),
        }
    }
}

/// Migration idempotente, sérialisée par un advisory lock : N workers + l'API
/// peuvent démarrer en même temps sans se marcher dessus.
pub async fn migrate(pool: &PgPool) -> anyhow::Result<()> {
    let mut tx = pool.begin().await?;
    sqlx::query("SELECT pg_advisory_xact_lock(4242)")
        .execute(&mut *tx)
        .await?;
    sqlx::raw_sql(SCHEMA).execute(&mut *tx).await?;
    tx.commit().await?;
    Ok(())
}

/// Insère un événement et le notifie dans la même requête (donc la même
/// transaction) : la notification n'est délivrée qu'au commit, jamais avant que
/// l'événement soit lisible pour un replay.
pub async fn emit<'e>(
    ex: impl PgExecutor<'e>,
    run_id: Uuid,
    kind: &str,
    data: serde_json::Value,
) -> anyhow::Result<()> {
    sqlx::query(
        r#"
        WITH e AS (
            INSERT INTO run_events (run_id, kind, data) VALUES ($1, $2, $3)
            RETURNING id, run_id, kind, data
        )
        SELECT pg_notify($4, json_build_object(
            'id', id, 'run_id', run_id, 'kind', kind, 'data', data)::text)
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
