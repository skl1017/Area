//! API : création de runs et suivi en SSE.
//!
//! - `POST /runs`              `{ "steps": 5, "step_ms": 200 }` -> `{ "id": … }`
//! - `GET  /runs/{id}`         état du run
//! - `GET  /runs/{id}/events`  flux SSE (replay + live, supporte `Last-Event-ID`)
//! - `GET  /stats`             métriques du spike (répartition, doublons, latences…)
//! - `GET  /`                  mini viewer HTML
//!
//! Env : `DATABASE_URL`, `API_ADDR` (défaut `0.0.0.0:8080`), `API_POOL_SIZE` (défaut 16).

mod hub;

use std::{
    convert::Infallible,
    sync::{
        Arc,
        atomic::{AtomicUsize, Ordering},
    },
};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{
        Html, IntoResponse, Response,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use futures::Stream;
use hub::{Hub, Msg};
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgListener};
use sse_spike::{CH_RUN_EVENTS, RunEvent, connect, env_or, init_tracing, is_terminal, notify_queued};
use tokio::sync::{broadcast::error::RecvError, mpsc};
use tokio_stream::{StreamExt, wrappers::ReceiverStream};
use tracing::{info, warn};
use uuid::Uuid;

struct AppState {
    pool: PgPool,
    hub: Hub,
    sse_clients: AtomicUsize,
    sse_clients_peak: AtomicUsize,
}

type Shared = Arc<AppState>;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    init_tracing();
    let addr = env_or("API_ADDR", "0.0.0.0:8080".to_string());
    let pool = connect(env_or("API_POOL_SIZE", 16)).await?;

    let state: Shared = Arc::new(AppState {
        pool: pool.clone(),
        hub: Hub::default(),
        sse_clients: AtomicUsize::new(0),
        sse_clients_peak: AtomicUsize::new(0),
    });

    let mut listener = PgListener::connect_with(&pool).await?;
    listener.listen(CH_RUN_EVENTS).await?;
    let st = state.clone();
    tokio::spawn(async move { st.hub.run(listener).await });

    let app = Router::new()
        .route("/", get(|| async { Html(include_str!("../../../static/index.html")) }))
        .route("/healthz", get(|| async { "ok" }))
        .route("/runs", post(create_run))
        .route("/runs/{id}", get(get_run))
        .route("/runs/{id}/events", get(run_events))
        .route("/stats", get(stats))
        .with_state(state);

    let tcp = tokio::net::TcpListener::bind(&addr).await?;
    info!(%addr, "api ready");
    axum::serve(tcp, app).await?;
    Ok(())
}

#[derive(Deserialize)]
struct CreateRun {
    steps: Option<i32>,
    step_ms: Option<i32>,
}

async fn create_run(State(st): State<Shared>, Json(body): Json<CreateRun>) -> Result<impl IntoResponse, AppError> {
    let id = Uuid::new_v4();
    sqlx::query("INSERT INTO runs (id, steps, step_ms) VALUES ($1, $2, $3)")
        .bind(id)
        .bind(body.steps.unwrap_or(5).clamp(0, 1000))
        .bind(body.step_ms.unwrap_or(200).clamp(0, 60_000))
        .execute(&st.pool)
        .await?;
    notify_queued(&st.pool).await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": id }))))
}

async fn get_run(State(st): State<Shared>, Path(id): Path<Uuid>) -> Result<Json<Value>, AppError> {
    let row: Option<(Value,)> = sqlx::query_as("SELECT to_jsonb(r) FROM runs r WHERE id = $1")
        .bind(id)
        .fetch_optional(&st.pool)
        .await?;
    row.map(|(v,)| Json(v)).ok_or(AppError::NotFound)
}

// --- SSE -------------------------------------------------------------------

async fn run_events(
    State(st): State<Shared>,
    Path(run_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, AppError> {
    let exists: Option<(i32,)> = sqlx::query_as("SELECT 1 FROM runs WHERE id = $1")
        .bind(run_id)
        .fetch_optional(&st.pool)
        .await?;
    exists.ok_or(AppError::NotFound)?;

    let last_id: i64 = headers
        .get("last-event-id")
        .and_then(|v| v.to_str().ok()?.parse().ok())
        .unwrap_or(0);

    let (tx, rx) = mpsc::channel::<Event>(32);
    tokio::spawn(async move {
        let n = st.sse_clients.fetch_add(1, Ordering::Relaxed) + 1;
        st.sse_clients_peak.fetch_max(n, Ordering::Relaxed);
        if let Err(e) = pump(&st, run_id, last_id, &tx).await {
            warn!(%run_id, error = %e, "sse pump ended with error");
        }
        st.sse_clients.fetch_sub(1, Ordering::Relaxed);
        st.hub.release(run_id);
    });

    Ok(Sse::new(ReceiverStream::new(rx).map(Ok)).keep_alive(KeepAlive::default()))
}

/// Alimente un client SSE. On s'abonne AVANT le replay pour ne rien rater
/// entre la lecture DB et le live ; les doublons sont filtrés par id.
async fn pump(st: &AppState, run_id: Uuid, mut last: i64, tx: &mpsc::Sender<Event>) -> anyhow::Result<()> {
    let mut sub = st.hub.subscribe(run_id);
    if replay(&st.pool, run_id, &mut last, tx).await? {
        return Ok(());
    }
    loop {
        let msg = tokio::select! {
            _ = tx.closed() => return Ok(()), // client parti
            msg = sub.recv() => msg,
        };
        let done = match msg {
            Ok(Msg::Event(ev)) if ev.id > last => send(tx, &ev, &mut last).await?,
            Ok(Msg::Event(_)) => false, // déjà envoyé par le replay
            Ok(Msg::Resync) | Err(RecvError::Lagged(_)) => replay(&st.pool, run_id, &mut last, tx).await?,
            Err(RecvError::Closed) => true,
        };
        if done {
            return Ok(());
        }
    }
}

/// Envoie les événements `> last` depuis la DB. Renvoie `true` si le run est terminé.
async fn replay(pool: &PgPool, run_id: Uuid, last: &mut i64, tx: &mpsc::Sender<Event>) -> anyhow::Result<bool> {
    let rows: Vec<(i64, String, Value)> =
        sqlx::query_as("SELECT id, kind, data FROM run_events WHERE run_id = $1 AND id > $2 ORDER BY id")
            .bind(run_id)
            .bind(*last)
            .fetch_all(pool)
            .await?;
    for (id, kind, data) in rows {
        if send(tx, &RunEvent { id, run_id, kind, data }, last).await? {
            return Ok(true);
        }
    }
    Ok(false)
}

/// Envoie un événement au client. Renvoie `true` s'il est terminal.
async fn send(tx: &mpsc::Sender<Event>, ev: &RunEvent, last: &mut i64) -> anyhow::Result<bool> {
    *last = ev.id;
    let event = Event::default().id(ev.id.to_string()).event(&ev.kind).data(ev.data.to_string());
    tx.send(event).await?;
    Ok(is_terminal(&ev.kind))
}

// --- Stats -----------------------------------------------------------------

async fn stats(State(st): State<Shared>) -> Result<Json<Value>, AppError> {
    let (db,): (Value,) = sqlx::query_as(
        r#"
        SELECT jsonb_build_object(
          'by_status', (SELECT coalesce(jsonb_object_agg(status, n), '{}') FROM
                          (SELECT status, count(*) n FROM runs GROUP BY status) s),
          'by_worker', (SELECT coalesce(jsonb_object_agg(worker, n), '{}') FROM
                          (SELECT worker, count(*) n FROM runs WHERE worker IS NOT NULL GROUP BY worker) w),
          'retried', (SELECT count(*) FROM runs WHERE attempts > 1),
          'queue_wait_ms', (SELECT jsonb_build_object(
                'p50', percentile_cont(0.5)  WITHIN GROUP (ORDER BY ms),
                'p95', percentile_cont(0.95) WITHIN GROUP (ORDER BY ms),
                'max', max(ms))
              FROM (SELECT extract(epoch FROM started_at - created_at) * 1000 AS ms
                      FROM runs WHERE started_at IS NOT NULL) q),
          'workers', (SELECT jsonb_build_object(
                'count', count(*), 'boot_ms_avg', round(avg(boot_ms)), 'boot_ms_max', max(boot_ms))
              FROM workers)
        )
        "#,
    )
    .fetch_one(&st.pool)
    .await?;

    Ok(Json(json!({
        "db": db,
        "api": {
            "sse_clients": st.sse_clients.load(Ordering::Relaxed),
            "sse_clients_peak": st.sse_clients_peak.load(Ordering::Relaxed),
            "hub_runs": st.hub.len(),
            "pool_size": st.pool.size(),
            "pool_idle": st.pool.num_idle(),
        }
    })))
}

// --- Erreurs ---------------------------------------------------------------

enum AppError {
    NotFound,
    Internal(anyhow::Error),
}

impl<E: Into<anyhow::Error>> From<E> for AppError {
    fn from(e: E) -> Self {
        AppError::Internal(e.into())
    }
}

impl IntoResponse for AppError {
    fn into_response(self) -> Response {
        match self {
            AppError::NotFound => StatusCode::NOT_FOUND.into_response(),
            AppError::Internal(e) => {
                warn!(error = %e, "internal error");
                (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response()
            }
        }
    }
}
