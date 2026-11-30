-- File de jobs : claim via `FOR UPDATE SKIP LOCKED`.
CREATE TABLE IF NOT EXISTS runs (
    id           UUID PRIMARY KEY,
    status       TEXT NOT NULL DEFAULT 'queued',  -- queued | running | succeeded | failed
    steps        INT  NOT NULL,
    step_ms      INT  NOT NULL,
    worker       TEXT,
    attempts     INT  NOT NULL DEFAULT 0,
    heartbeat_at TIMESTAMPTZ,                     -- bail : renouvelé tant que le worker vit
    created_at   TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp(),
    started_at   TIMESTAMPTZ,
    finished_at  TIMESTAMPTZ
);
CREATE INDEX IF NOT EXISTS runs_queued_idx ON runs (created_at) WHERE status = 'queued';

-- Journal append-only des événements : source de vérité du replay SSE (`Last-Event-ID`).
CREATE TABLE IF NOT EXISTS run_events (
    id         BIGSERIAL PRIMARY KEY,
    run_id     UUID  NOT NULL REFERENCES runs(id) ON DELETE CASCADE,
    kind       TEXT  NOT NULL,
    data       JSONB NOT NULL,
    created_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS run_events_run_idx ON run_events (run_id, id);

-- Chaque worker s'y enregistre une fois prêt (mesure du démarrage).
CREATE TABLE IF NOT EXISTS workers (
    id       TEXT PRIMARY KEY,
    boot_ms  INT  NOT NULL,
    ready_at TIMESTAMPTZ NOT NULL DEFAULT clock_timestamp()
);
