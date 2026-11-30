//! API : création de runs et suivi en SSE.
//!
//! - `POST /runs`              `{ "steps": 5, "step_ms": 200 }` -> `{ "id": … }`
//! - `GET  /runs/{id}`         état du run
//! - `GET  /runs/{id}/events`  flux SSE (replay + live, supporte `Last-Event-ID`)
//! - `GET  /stats`             métriques du spike (répartition, doublons, latences…)
//! - `GET  /`                  mini viewer HTML
//!
//! Fan-out : UNE connexion `LISTEN run_events` par instance d'API, puis un
//! `broadcast` tokio par run suivi. Le nombre de clients SSE ne consomme donc
//! pas de connexions Postgres (sauf la requête de replay, brève).

use std::{
    collections::HashMap,
    convert::Infallible,
    sync::{
        Arc, Mutex,
        atomic::{AtomicUsize, Ordering},
    },
    time::Duration,
};

use axum::{
    Json, Router,
    extract::{Path, State},
    http::{HeaderMap, StatusCode},
    response::{
        Html, IntoResponse,
        sse::{Event, KeepAlive, Sse},
    },
    routing::{get, post},
};
use futures::Stream;
use serde::Deserialize;
use serde_json::{Value, json};
use sqlx::{PgPool, postgres::PgListener};
use sse_spike::{CH_RUN_EVENTS, CH_RUNS_QUEUED, RunEvent, connect, init_tracing, is_terminal, migrate};
use tokio::sync::{broadcast, mpsc};
use tokio_stream::{StreamExt, wrappers::ReceiverStream};
use tracing::{info, warn};
use uuid::Uuid;

#[derive(Clone)]
enum Msg {
    Event(Arc<RunEvent>),
    /// Le listener s'est reconnecté : des notifications ont pu être perdues,
    /// les abonnés doivent relire la DB depuis leur dernier id.
    Resync,
}

#[derive(Default)]
struct Hub {
    subs: Mutex<HashMap<Uuid, broadcast::Sender<Msg>>>,
}

impl Hub {
    fn subscribe(&self, run_id: Uuid) -> broadcast::Receiver<Msg> {
        self.subs
            .lock()
            .unwrap()
            .entry(run_id)
            .or_insert_with(|| broadcast::channel(64).0)
            .subscribe()
    }

    fn publish(&self, ev: RunEvent) {
        if let Some(tx) = self.subs.lock().unwrap().get(&ev.run_id) {
            let _ = tx.send(Msg::Event(Arc::new(ev)));
        }
    }

    fn resync_all(&self) {
        for tx in self.subs.lock().unwrap().values() {
            let _ = tx.send(Msg::Resync);
        }
    }

    /// À appeler après avoir droppé son `Receiver`.
    fn release(&self, run_id: Uuid) {
        let mut subs = self.subs.lock().unwrap();
        if subs.get(&run_id).is_some_and(|tx| tx.receiver_count() == 0) {
            subs.remove(&run_id);
        }
    }

    fn len(&self) -> usize {
        self.subs.lock().unwrap().len()
    }
}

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
    let url = std::env::var("DATABASE_URL")?;
    let pool_size: u32 = std::env::var("API_POOL_SIZE")
        .ok()
        .and_then(|v| v.parse().ok())
        .unwrap_or(16);
    let addr = std::env::var("API_ADDR").unwrap_or_else(|_| "0.0.0.0:8080".into());

    let pool = connect(&url, pool_size).await?;
    migrate(&pool).await?;

    let state: Shared = Arc::new(AppState {
        pool: pool.clone(),
        hub: Hub::default(),
        sse_clients: AtomicUsize::new(0),
        sse_clients_peak: AtomicUsize::new(0),
    });

    let mut listener = PgListener::connect_with(&pool).await?;
    listener.listen(CH_RUN_EVENTS).await?;
    tokio::spawn(listen_loop(listener, state.clone()));

    let app = Router::new()
        .route("/", get(|| async { Html(include_str!("../../static/index.html")) }))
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

async fn listen_loop(mut listener: PgListener, state: Shared) {
    loop {
        match listener.try_recv().await {
            Ok(Some(n)) => match serde_json::from_str::<RunEvent>(n.payload()) {
                Ok(ev) => state.hub.publish(ev),
                Err(e) => warn!(error = %e, "bad notification payload"),
            },
            // Connexion perdue puis rétablie par sqlx : on a pu rater des events.
            Ok(None) => {
                warn!("listener reconnected, asking subscribers to resync");
                state.hub.resync_all();
            }
            Err(e) => {
                warn!(error = %e, "listener error");
                tokio::time::sleep(Duration::from_millis(500)).await;
            }
        }
    }
}

#[derive(Deserialize)]
struct CreateRun {
    steps: Option<i32>,
    step_ms: Option<i32>,
}

async fn create_run(
    State(st): State<Shared>,
    Json(body): Json<CreateRun>,
) -> Result<impl IntoResponse, AppError> {
    let id = Uuid::new_v4();
    sqlx::query(
        r#"
        WITH r AS (INSERT INTO runs (id, steps, step_ms) VALUES ($1, $2, $3) RETURNING id)
        SELECT pg_notify($4, '') FROM r
        "#,
    )
    .bind(id)
    .bind(body.steps.unwrap_or(5).clamp(0, 1000))
    .bind(body.step_ms.unwrap_or(200).clamp(0, 60_000))
    .bind(CH_RUNS_QUEUED)
    .execute(&st.pool)
    .await?;
    Ok((StatusCode::CREATED, Json(json!({ "id": id }))))
}

async fn get_run(State(st): State<Shared>, Path(id): Path<Uuid>) -> Result<Json<Value>, AppError> {
    let row: Option<(Value,)> = sqlx::query_as("SELECT to_jsonb(r) FROM runs r WHERE id = $1")
        .bind(id)
        .fetch_optional(&st.pool)
        .await?;
    row.map(|(v,)| Json(v)).ok_or(AppError::NotFound)
}

async fn run_events(
    State(st): State<Shared>,
    Path(run_id): Path<Uuid>,
    headers: HeaderMap,
) -> Result<Sse<impl Stream<Item = Result<Event, Infallible>>>, AppError> {
    let exists: Option<(i32,)> = sqlx::query_as("SELECT 1 FROM runs WHERE id = $1")
        .bind(run_id)
        .fetch_optional(&st.pool)
        .await?;
    if exists.is_none() {
        return Err(AppError::NotFound);
    }

    let last_id: i64 = headers
        .get("last-event-id")
        .and_then(|v| v.to_str().ok())
        .and_then(|v| v.parse().ok())
        .unwrap_or(0);

    let (tx, rx) = mpsc::channel::<Event>(32);
    let st2 = st.clone();
    tokio::spawn(async move {
        let n = st2.sse_clients.fetch_add(1, Ordering::Relaxed) + 1;
        st2.sse_clients_peak.fetch_max(n, Ordering::Relaxed);
        if let Err(e) = pump(&st2, run_id, last_id, tx).await {
            warn!(%run_id, error = %e, "sse pump ended with error");
        }
        st2.sse_clients.fetch_sub(1, Ordering::Relaxed);
        st2.hub.release(run_id);
    });

    Ok(Sse::new(ReceiverStream::new(rx).map(Ok)).keep_alive(KeepAlive::default()))
}

/// Alimente un client SSE. On s'abonne AVANT le replay pour ne rien rater
/// entre la lecture DB et le live ; les doublons sont filtrés par id.
async fn pump(st: &AppState, run_id: Uuid, mut last: i64, tx: mpsc::Sender<Event>) -> anyhow::Result<()> {
    let mut sub = st.hub.subscribe(run_id);

    if replay(&st.pool, run_id, &mut last, &tx).await? {
        return Ok(());
    }

    loop {
        tokio::select! {
            _ = tx.closed() => return Ok(()),  // client parti
            msg = sub.recv() => match msg {
                Ok(Msg::Event(ev)) => {
                    if ev.id <= last { continue; }
                    last = ev.id;
                    tx.send(to_sse(&ev)).await?;
                    if is_terminal(&ev.kind) { return Ok(()); }
                }
                Ok(Msg::Resync) | Err(broadcast::error::RecvError::Lagged(_)) => {
                    if replay(&st.pool, run_id, &mut last, &tx).await? { return Ok(()); }
                }
                Err(broadcast::error::RecvError::Closed) => return Ok(()),
            }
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
        *last = id;
        let terminal = is_terminal(&kind);
        tx.send(to_sse(&RunEvent { id, run_id, kind, data })).await?;
        if terminal {
            return Ok(true);
        }
    }
    Ok(false)
}

fn to_sse(ev: &RunEvent) -> Event {
    Event::default()
        .id(ev.id.to_string())
        .event(&ev.kind)
        .data(ev.data.to_string())
}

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
    fn into_response(self) -> axum::response::Response {
        match self {
            AppError::NotFound => StatusCode::NOT_FOUND.into_response(),
            AppError::Internal(e) => {
                warn!(error = %e, "internal error");
                (StatusCode::INTERNAL_SERVER_ERROR, e.to_string()).into_response()
            }
        }
    }
}
