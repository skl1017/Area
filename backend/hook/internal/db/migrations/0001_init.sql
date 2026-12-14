-- +goose Up
CREATE TABLE trigger_subscriptions (
  id                   bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  workflow_id          uuid NOT NULL UNIQUE,
  version              integer NOT NULL,
  user_id              uuid NOT NULL,
  trigger_type         text NOT NULL,
  config               jsonb NOT NULL DEFAULT '{}',
  connection_id        uuid,
  mode                 text NOT NULL DEFAULT 'poll',
  interval_sec         integer NOT NULL DEFAULT 60,
  next_poll_at         timestamptz NOT NULL,
  cursor               text,
  status               text NOT NULL DEFAULT 'baseline',
  consecutive_failures integer NOT NULL DEFAULT 0,
  CONSTRAINT trigger_subscriptions_status_check
    CHECK (status IN ('baseline', 'active', 'paused_auth'))
);

CREATE INDEX trigger_subscriptions_due ON trigger_subscriptions (status, next_poll_at);

CREATE TABLE seen_events (
  subscription_id bigint NOT NULL REFERENCES trigger_subscriptions (id) ON DELETE CASCADE,
  event_key       text NOT NULL,
  seen_at         timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (subscription_id, event_key)
);

CREATE TABLE outbox (
  id           bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  exchange     text NOT NULL,
  routing_key  text NOT NULL,
  payload      jsonb NOT NULL,
  created_at   timestamptz NOT NULL DEFAULT now(),
  sent_at      timestamptz
);

CREATE INDEX outbox_pending ON outbox (created_at) WHERE sent_at IS NULL;

-- +goose Down
DROP TABLE IF EXISTS outbox;
DROP TABLE IF EXISTS seen_events;
DROP TABLE IF EXISTS trigger_subscriptions;