-- +goose Up
CREATE TABLE workflow_trigger_guard (
  workflow_id              uuid PRIMARY KEY,
  last_deactivated_version integer     NOT NULL DEFAULT 0,
  last_deactivated_at      timestamptz NOT NULL DEFAULT '1970-01-01T00:00:00Z'
);

-- +goose Down
DROP TABLE IF EXISTS workflow_trigger_guard;