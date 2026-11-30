//! Worker : claim des runs en file et exécution simulée (I/O-bound : `sleep`
//! par étape, comme un appel HTTP vers un service tiers).
//!
//! Env :
//! - `DATABASE_URL`
//! - `WORKER_CONCURRENCY` (défaut 4) : runs exécutés en parallèle par ce worker.
//! - `WORKER_ID` (défaut `$HOSTNAME`, soit l'id du conteneur sous Docker).
//! - `LEASE_SECS` (défaut 10) : un run `running` sans heartbeat depuis ce délai
//!   est considéré orphelin (worker crashé / OOM-killed) et remis en file.

use std::{
    sync::Arc,
    time::{Duration, Instant},
};

use serde_json::json;
use sqlx::{PgPool, postgres::PgListener};
use sse_spike::{CH_RUNS_QUEUED, connect, emit, env_or, finish, init_tracing, notify_queued};
use tokio::sync::{Semaphore, watch};
use tracing::{error, info, warn};
use uuid::Uuid;

/// Filet de sécurité si une notification est perdue (reconnexion du listener…).
const IDLE_POLL: Duration = Duration::from_secs(1);
const SHUTDOWN_GRACE: Duration = Duration::from_secs(10);
const HEARTBEAT_EVERY: Duration = Duration::from_secs(2);
const REAP_EVERY: Duration = Duration::from_secs(3);
const MAX_ATTEMPTS: i32 = 3;

struct Job {
    id: Uuid,
    steps: i32,
    step_ms: i32,
}

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    let boot = Instant::now();
    init_tracing();

    let concurrency: usize = env_or("WORKER_CONCURRENCY", 4);
    let lease_secs: f64 = env_or("LEASE_SECS", 10.0);
    let worker_id = std::env::var("WORKER_ID")
        .or_else(|_| std::env::var("HOSTNAME"))
        .unwrap_or_else(|_| Uuid::new_v4().to_string());

    // +1 pour la boucle de claim ; le listener a sa propre connexion.
    let pool = connect(concurrency as u32 + 1).await?;
    let mut listener = PgListener::connect_with(&pool).await?;
    listener.listen(CH_RUNS_QUEUED).await?;

    let boot_ms = boot.elapsed().as_millis() as i32;
    register(&pool, &worker_id, boot_ms).await?;
    info!(%worker_id, concurrency, boot_ms, "worker ready");

    tokio::spawn(reaper(pool.clone(), lease_secs));

    let mut shutdown = shutdown_signal();
    let sem = Arc::new(Semaphore::new(concurrency));

    loop {
        let permit = tokio::select! {
            p = sem.clone().acquire_owned() => p?,
            _ = shutdown.changed() => break,
        };

        match claim(&pool, &worker_id).await {
            Ok(Some(job)) => {
                let (pool, worker_id) = (pool.clone(), worker_id.clone());
                tokio::spawn(async move {
                    execute(&pool, &worker_id, job).await;
                    drop(permit);
                });
            }
            // File vide : on attend un NOTIFY (ou le poll de secours).
            Ok(None) => tokio::select! {
                r = listener.recv() => { r?; }
                _ = tokio::time::sleep(IDLE_POLL) => {}
                _ = shutdown.changed() => break,
            },
            Err(e) => {
                error!(error = %e, "claim failed");
                tokio::time::sleep(IDLE_POLL).await;
            }
        }
    }

    // Arrêt propre : on ne prend plus de run, on attend ceux en cours.
    let t = Instant::now();
    info!("shutting down, draining in-flight runs");
    let drained = tokio::time::timeout(SHUTDOWN_GRACE, sem.acquire_many(concurrency as u32)).await;
    info!(drained = drained.is_ok(), ms = t.elapsed().as_millis() as u64, "bye");
    Ok(())
}

async fn register(pool: &PgPool, worker_id: &str, boot_ms: i32) -> anyhow::Result<()> {
    sqlx::query(
        "INSERT INTO workers (id, boot_ms) VALUES ($1, $2)
         ON CONFLICT (id) DO UPDATE SET boot_ms = EXCLUDED.boot_ms, ready_at = clock_timestamp()",
    )
    .bind(worker_id)
    .bind(boot_ms)
    .execute(pool)
    .await?;
    Ok(())
}

/// Prend le plus ancien run en file. `SKIP LOCKED` = N workers concurrents ne
/// se bloquent pas et ne prennent jamais le même run.
async fn claim(pool: &PgPool, worker_id: &str) -> anyhow::Result<Option<Job>> {
    let row: Option<(Uuid, i32, i32)> = sqlx::query_as(
        r#"
        UPDATE runs
           SET status = 'running', worker = $1, attempts = attempts + 1,
               started_at = clock_timestamp(), heartbeat_at = clock_timestamp()
         WHERE id = (
            SELECT id FROM runs
             WHERE status = 'queued'
             ORDER BY created_at
             FOR UPDATE SKIP LOCKED
             LIMIT 1)
        RETURNING id, steps, step_ms
        "#,
    )
    .bind(worker_id)
    .fetch_optional(pool)
    .await?;
    Ok(row.map(|(id, steps, step_ms)| Job { id, steps, step_ms }))
}

/// Exécute un run jusqu'à un état terminal (`succeeded` ou `failed`).
async fn execute(pool: &PgPool, worker_id: &str, job: Job) {
    // Heartbeat indépendant des étapes : une action longue (> bail) ne doit pas
    // faire croire que le worker est mort.
    let hb = tokio::spawn(heartbeat(pool.clone(), job.id));
    let res = run_steps(pool, worker_id, &job).await;
    hb.abort();

    if let Err(e) = res {
        error!(run_id = %job.id, error = %e, "run failed");
        let _ = finish(pool, job.id, "failed", json!({ "reason": e.to_string() })).await;
    }
}

async fn run_steps(pool: &PgPool, worker_id: &str, job: &Job) -> anyhow::Result<()> {
    emit(pool, job.id, "started", json!({ "worker": worker_id })).await?;
    for step in 1..=job.steps {
        tokio::time::sleep(Duration::from_millis(job.step_ms as u64)).await;
        emit(pool, job.id, "progress", json!({ "step": step, "total": job.steps })).await?;
    }
    finish(pool, job.id, "succeeded", json!({ "worker": worker_id })).await
}

async fn heartbeat(pool: PgPool, run_id: Uuid) {
    let mut tick = tokio::time::interval(HEARTBEAT_EVERY);
    loop {
        tick.tick().await;
        let _ = sqlx::query("UPDATE runs SET heartbeat_at = clock_timestamp() WHERE id = $1")
            .bind(run_id)
            .execute(&pool)
            .await;
    }
}

/// Remet en file les runs dont le bail a expiré (ou les échoue après
/// `MAX_ATTEMPTS`). Tous les workers le font : les verrous de ligne de
/// l'`UPDATE` garantissent qu'un run n'est récupéré qu'une fois.
async fn reaper(pool: PgPool, lease_secs: f64) {
    let mut tick = tokio::time::interval(REAP_EVERY);
    loop {
        tick.tick().await;
        if let Err(e) = reap(&pool, lease_secs).await {
            error!(error = %e, "reaper failed");
        }
    }
}

async fn reap(pool: &PgPool, lease_secs: f64) -> anyhow::Result<()> {
    let rows: Vec<(Uuid, String, i32)> = sqlx::query_as(
        r#"
        UPDATE runs
           SET status = CASE WHEN attempts >= $2 THEN 'failed' ELSE 'queued' END,
               finished_at = CASE WHEN attempts >= $2 THEN clock_timestamp() END,
               worker = NULL
         WHERE status = 'running'
           AND heartbeat_at < clock_timestamp() - make_interval(secs => $1)
        RETURNING id, status, attempts
        "#,
    )
    .bind(lease_secs)
    .bind(MAX_ATTEMPTS)
    .fetch_all(pool)
    .await?;

    for (id, status, attempts) in &rows {
        let kind = if status == "failed" { "failed" } else { "requeued" };
        warn!(run_id = %id, attempts, kind, "orphan run reaped");
        if let Err(e) = emit(pool, *id, kind, json!({ "reason": "lease expired", "attempts": attempts })).await {
            error!(run_id = %id, error = %e, "reap event not emitted");
        }
    }
    if !rows.is_empty() {
        notify_queued(pool).await?;
    }
    Ok(())
}

fn shutdown_signal() -> watch::Receiver<bool> {
    let (tx, rx) = watch::channel(false);
    tokio::spawn(async move {
        use tokio::signal::unix::{SignalKind, signal};
        let mut term = signal(SignalKind::terminate()).expect("sigterm handler");
        tokio::select! {
            _ = term.recv() => {}
            _ = tokio::signal::ctrl_c() => {}
        }
        let _ = tx.send(true);
    });
    rx
}
